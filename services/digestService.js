const User = require('../models/User');
const CommunityPost = require('../models/CommunityPost');
const Work = require('../models/Work');
const Ship = require('../models/Ship');
const { sendEmail } = require('./emailService');

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getIsoWeekKey(date = new Date()) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

async function gatherWeeklyHighlights() {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  let topPosts = await CommunityPost.find({ createdAt: { $gte: weekAgo } })
    .sort({ likesCount: -1, commentsCount: -1, createdAt: -1 })
    .limit(3)
    .populate('user', 'username')
    .lean();

  if (topPosts.length === 0) {
    topPosts = await CommunityPost.find()
      .sort({ likesCount: -1, commentsCount: -1, createdAt: -1 })
      .limit(3)
      .populate('user', 'username')
      .lean();
  }

  let topWorks = await Work.find({ updatedAt: { $gte: weekAgo } })
    .sort({ kudosCount: -1, hitsCount: -1, updatedAt: -1 })
    .limit(3)
    .populate('author', 'username')
    .lean();

  if (topWorks.length === 0) {
    topWorks = await Work.find()
      .sort({ kudosCount: -1, hitsCount: -1, updatedAt: -1 })
      .limit(3)
      .populate('author', 'username')
      .lean();
  }

  const topShips = await Ship.find()
    .sort({ votesCount: -1, allTimeVotesCount: -1 })
    .limit(3)
    .lean();

  return { topPosts, topWorks, topShips };
}

function buildDigestHtml({ username, weekKey, topPosts, topWorks, topShips }) {
  const baseUrl = (process.env.CLIENT_URL || 'https://bl-verse.netlify.app').replace(/\/+$/, '');

  const postsHtml = topPosts.length
    ? topPosts
        .map((p) => {
          const author = escapeHtml(p.user?.username || 'Fan');
          const snippet = escapeHtml((p.content || '').slice(0, 140));
          return `<li style="margin-bottom: 10px;">
            <strong>@${author}</strong>: "${snippet}${p.content?.length > 140 ? '...' : ''}"
            <span style="color:#6B7280;font-size:12px;"> (${p.likesCount || 0} likes · ${p.commentsCount || 0} comments)</span>
          </li>`;
        })
        .join('')
    : '<li style="color:#6B7280;">No community posts yet this week.</li>';

  const worksHtml = topWorks.length
    ? topWorks
        .map((w) => {
          const author = escapeHtml(w.author?.username || 'Anonymous');
          const title = escapeHtml(w.title);
          const link = `${baseUrl}/works/${w._id}`;
          return `<li style="margin-bottom: 10px;">
            <a href="${link}" style="color:#C2255C;font-weight:600;text-decoration:none;">${title}</a>
            by @${author}
            <span style="color:#6B7280;font-size:12px;"> (${w.chaptersCount || 1} parts · ${w.kudosCount || 0} kudos)</span>
          </li>`;
        })
        .join('')
    : '<li style="color:#6B7280;">No works updated yet this week.</li>';

  const shipsHtml = topShips.length
    ? topShips
        .map((s, idx) => {
          return `<li style="margin-bottom: 8px;">
            <strong>#${idx + 1} ${escapeHtml(s.name)}</strong>${s.drama ? ` (${escapeHtml(s.drama)})` : ''}
            — ${s.votesCount || 0} votes
          </li>`;
        })
        .join('')
    : '<li style="color:#6B7280;">No ships nominated yet.</li>';

  return `
    <div style="font-family: Inter, Arial, sans-serif; max-width: 600px; margin: 0 auto; color: #111827; background: #ffffff; border: 1px solid #E5E7EB; border-radius: 12px; padding: 24px;">
      <div style="border-bottom: 1px solid #E5E7EB; padding-bottom: 14px; margin-bottom: 18px;">
        <div style="color: #C2255C; font-size: 13px; font-weight: 700; text-transform: uppercase;">BLverse Weekly · ${escapeHtml(weekKey)}</div>
        <h1 style="margin: 6px 0 0; font-size: 22px; color: #111827;">What's Hot in BLverse</h1>
      </div>

      <p style="font-size: 15px; line-height: 1.5; color: #374151;">
        Hi @${escapeHtml(username)}, here is what fans are talking about, reading, and shipping this week:
      </p>

      <h2 style="font-size: 16px; color: #111827; margin-top: 20px; border-left: 3px solid #C2255C; padding-left: 10px;">Top Community Buzz</h2>
      <ul style="padding-left: 18px; font-size: 14px; color: #374151;">${postsHtml}</ul>

      <h2 style="font-size: 16px; color: #111827; margin-top: 20px; border-left: 3px solid #C2255C; padding-left: 10px;">Trending Works &amp; Fanfic</h2>
      <ul style="padding-left: 18px; font-size: 14px; color: #374151;">${worksHtml}</ul>

      <h2 style="font-size: 16px; color: #111827; margin-top: 20px; border-left: 3px solid #C2255C; padding-left: 10px;">Top Ships This Week</h2>
      <ul style="padding-left: 18px; font-size: 14px; color: #374151;">${shipsHtml}</ul>

      <div style="margin-top: 24px; text-align: center;">
        <a href="${baseUrl}/home" style="display: inline-block; padding: 12px 24px; background-color: #C2255C; color: #ffffff; font-weight: 600; text-decoration: none; border-radius: 8px;">
          Open BLverse
        </a>
      </div>

      <p style="margin-top: 24px; padding-top: 14px; border-top: 1px solid #E5E7EB; font-size: 12px; color: #6B7280;">
        You can turn off weekly digests anytime in <a href="${baseUrl}/settings/profile" style="color:#C2255C;">Edit Profile</a>.
      </p>
    </div>
  `;
}

async function sendDigestToUser(userDoc, highlights) {
  const weekKey = getIsoWeekKey();
  const html = buildDigestHtml({
    username: userDoc.username,
    weekKey,
    ...highlights,
  });

  await sendEmail({
    to: userDoc.email,
    subject: `BLverse Weekly (${weekKey}): What's Hot in BL`,
    html,
  });

  await User.updateOne({ _id: userDoc._id }, { $set: { lastDigestWeekKey: weekKey } });
}

/**
 * Runs on Mondays UTC (or manually triggered) to email opted-in verified users once per ISO week.
 */
async function runWeeklyDigestJob({ forceDayCheck = true } = {}) {
  if (!process.env.BREVO_API_KEY) {
    return { skipped: true, reason: 'BREVO_API_KEY not configured', sent: 0 };
  }

  const now = new Date();
  if (forceDayCheck && now.getUTCDay() !== 1) {
    return { skipped: true, reason: 'Not Monday UTC', sent: 0 };
  }

  const weekKey = getIsoWeekKey(now);
  const recipients = await User.find({
    isVerified: true,
    'preferences.weeklyDigest': { $ne: false },
    lastDigestWeekKey: { $ne: weekKey },
  })
    .select('_id email username')
    .limit(200)
    .lean();

  if (recipients.length === 0) {
    return { skipped: false, sent: 0, weekKey };
  }

  const highlights = await gatherWeeklyHighlights();
  let sent = 0;
  for (const u of recipients) {
    try {
      await sendDigestToUser(u, highlights);
      sent++;
    } catch (err) {
      console.warn(`Digest email failed for ${u.email}:`, err?.message);
    }
  }

  return { skipped: false, sent, weekKey };
}

module.exports = {
  gatherWeeklyHighlights,
  sendDigestToUser,
  runWeeklyDigestJob,
  getIsoWeekKey,
};

