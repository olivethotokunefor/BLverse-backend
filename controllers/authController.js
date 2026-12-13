const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const User = require('../models/User');
const { validationResult } = require('express-validator');
const { sendEmail, sendVerificationEmail, sendPasswordResetEmail } = require('../services/emailService');

// Generate JWT Token
const generateToken = (user) => {
  return jwt.sign(
    { id: user._id, role: user.role },
    process.env.JWT_SECRET,
    { expiresIn: '30d' }
  );
};

// @desc    Send a test email to verify SMTP configuration
// @route   POST /api/auth/email-test
// @access  Private
exports.emailTest = async (req, res) => {
  try {
    const to = (req.body && req.body.to) || req.user?.email;
    if (!to) return res.status(400).json({ message: 'Recipient email required' });
    const info = await sendEmail({
      to,
      subject: 'BLverse Test Email',
      html: '<p>Your BLverse Brevo email configuration is working.</p>',
    });
    return res.json({ ok: true, messageId: info?.messageId, response: info?.response });
  } catch (error) {
    const msg = (error && error.message) || 'Email test failed';
    return res.status(500).json({ ok: false, message: msg });
  }
};

// @desc    Resend verification email (and optionally expose token in dev)
// @route   POST /api/auth/resend-verification
// @access  Public
exports.resendVerification = async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email) return res.status(400).json({ message: 'Email is required' });

    const normalized = String(email).trim().toLowerCase();
    const user = await User.findOne({ email: normalized });
    if (!user) return res.status(404).json({ message: 'User not found' });
    if (user.isVerified) {
      return res.status(200).json({ message: 'Account is already verified. Please log in.' });
    }

    user.verificationToken = crypto.randomBytes(32).toString('hex');
    user.verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await user.save();

    try {
      await sendVerificationEmail(user.email, user.verificationToken);
    } catch (emailError) {
      console.error('Failed to resend verification email:', emailError);
      return res.status(502).json({
        message: emailError?.message || 'Could not send verification email right now. Check email configuration.',
      });
    }

    return res.status(200).json({
      message: 'Verification email resent. Please check your inbox and spam folder.',
    });
  } catch (error) {
    console.error('Resend verification error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Register a new user and return JWT token (auto-login)
// @route   POST /api/auth/register
// @access  Public
exports.register = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      const first = errors.array()[0];
      return res.status(400).json({ message: first?.msg || 'Validation error', errors: errors.array() });
    }

    let { username, email, password } = req.body;
    username = String(username || '').trim();
    email = String(email || '').trim().toLowerCase();

    // Check if user already exists (by email)
    let user = await User.findOne({ email });
    if (user) {
      // User exists - just return error
      return res.status(400).json({ message: 'Email already registered. Please login instead.' });
    }

    // Ensure username is unique; if taken, auto-suggest a unique variant
    const existingUsername = await User.findOne({ username });
    if (existingUsername) {
      const base = username.replace(/[^a-zA-Z0-9_]/g, '').slice(0, 20) || 'user';
      let candidate = base;
      let attempts = 0;
      while (attempts < 20) {
        const suffix = Math.floor(Math.random() * 10000).toString();
        candidate = `${base}${suffix}`;
        // eslint-disable-next-line no-await-in-loop
        const clash = await User.findOne({ username: candidate });
        if (!clash) break;
        attempts += 1;
      }
      username = candidate;
    }

    // Create verification token
    const verificationToken = crypto.randomBytes(32).toString('hex');
    const verificationTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    // Create new user (requires email verification before login)
    user = new User({
      username,
      email,
      password,
      isVerified: false,
      verificationToken,
      verificationTokenExpires,
    });

    await user.save();

    // Send verification email; roll back if sending fails so the account isn't stranded
    try {
      await sendVerificationEmail(user.email, verificationToken);
    } catch (emailError) {
      console.error('Failed to send verification email:', emailError);
      await User.deleteOne({ _id: user._id }).catch(() => {});
      return res.status(502).json({
        message: emailError?.message || 'Could not send verification email right now. Please check your email address and try again.',
      });
    }

    res.status(201).json({
      requiresVerification: true,
      message: 'Account created! Please check your inbox (and spam folder) and click the verification link to continue.',
      email: user.email,
      username: user.username,
    });
  } catch (error) {
    console.error('Registration error:', error);
    if (error && error.code === 11000) {
      return res.status(400).json({ message: 'Email or username already exists' });
    }
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Verify user email
// @route   POST /api/auth/verify-email
// @access  Public
exports.verifyEmail = async (req, res) => {
  try {
    const rawToken = req.body?.token || req.query?.token;
    const token = typeof rawToken === 'string' ? rawToken.trim() : '';

    if (!token) {
      return res.status(400).json({ message: 'Verification token is required' });
    }

    // Find user by active token OR idempotently match an already-verified token (guards StrictMode/double-clicks/email scanners)
    const user = await User.findOne({
      $or: [
        {
          verificationToken: token,
          verificationTokenExpires: { $gt: new Date() },
        },
        {
          lastVerifiedToken: token,
          isVerified: true,
        },
      ],
    });

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired verification token' });
    }

    const alreadyVerified = Boolean(user.verifiedAt && user.lastVerifiedToken === token);
    if (!alreadyVerified) {
      user.isVerified = true;
      user.verifiedAt = new Date();
      user.lastVerifiedToken = token;
      user.verificationToken = undefined;
      user.verificationTokenExpires = undefined;
      await user.save();
    }

    const authToken = generateToken(user);

    res.json({
      message: 'Email verified successfully.',
      alreadyVerified,
      token: authToken,
      user: {
        _id: user._id,
        username: user.username,
        email: user.email,
        role: user.role,
        isVerified: true,
        onboardingCompleted: !!user.onboardingCompleted,
        preferences: user.preferences || { favoriteCountries: [], favoriteGenres: [] },
      },
    });
  } catch (error) {
    console.error('Verify email error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
exports.login = async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = req.body?.password;

    // Check if user exists
    const user = await User.findOne({ email });
    if (!user) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(400).json({ message: 'Invalid credentials' });
    }

    if (!user.isVerified) {
      return res.status(403).json({
        requiresVerification: true,
        email: user.email,
        message: 'Please verify your email address before logging in. Check your inbox or spam folder.',
      });
    }

    // Generate token
    const token = generateToken(user);

    res.json({
      _id: user._id,
      username: user.username,
      email: user.email,
      role: user.role,
      onboardingCompleted: !!user.onboardingCompleted,
      preferences: user.preferences || { favoriteCountries: [], favoriteGenres: [] },
      token
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Request password reset email
// @route   POST /api/auth/forgot-password
// @access  Public
exports.forgotPassword = async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ message: 'Please enter your email address' });
    }

    const genericMsg =
      'If an account exists for that email, a password reset link has been sent. Please check your inbox and spam folder.';

    const user = await User.findOne({ email });
    if (!user) {
      return res.json({ message: genericMsg });
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');

    user.resetPasswordToken = hashedToken;
    user.resetPasswordExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour
    await user.save();

    try {
      await sendPasswordResetEmail(user.email, rawToken);
    } catch (emailError) {
      console.error('Forgot password email error:', emailError);
      user.resetPasswordToken = undefined;
      user.resetPasswordExpires = undefined;
      await user.save().catch(() => {});
      return res.status(502).json({
        message: 'Could not send reset email right now. Please try again shortly.',
      });
    }

    return res.json({ message: genericMsg });
  } catch (error) {
    console.error('Forgot password error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Reset password using emailed token
// @route   POST /api/auth/reset-password
// @access  Public
exports.resetPassword = async (req, res) => {
  try {
    const rawToken = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.password || req.body?.newPassword || '');

    if (!rawToken) {
      return res.status(400).json({ message: 'Reset token is required' });
    }
    if (newPassword.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }

    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
    const user = await User.findOne({
      resetPasswordToken: hashedToken,
      resetPasswordExpires: { $gt: new Date() },
    });

    if (!user) {
      return res.status(400).json({ message: 'Invalid or expired password reset link' });
    }

    user.password = newPassword;
    user.resetPasswordToken = undefined;
    user.resetPasswordExpires = undefined;
    // Proving inbox ownership via reset email also verifies the email
    if (!user.isVerified) {
      user.isVerified = true;
      user.verifiedAt = new Date();
      user.verificationToken = undefined;
      user.verificationTokenExpires = undefined;
    }

    await user.save();

    return res.json({ message: 'Password reset successfully. You can now log in with your new password.' });
  } catch (error) {
    console.error('Reset password error:', error);
    return res.status(500).json({ message: 'Server error' });
  }
};

// @desc    Get current user
// @route   GET /api/auth/me
// @access  Private
exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('-password');
    res.json(user);
  } catch (error) {
    console.error('Get user error:', error);
    res.status(500).json({ message: 'Server error' });
  }
};