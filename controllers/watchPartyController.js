const mongoose = require('mongoose');
const WatchParty = require('../models/WatchParty');
const User = require('../models/User');
const { getIO } = require('../realtime/io');

function computeLiveTimer(party) {
  const base = party.timerSeconds || 0;
  if (!party.timerRunning || !party.timerUpdatedAt) return base;
  const elapsed = Math.max(0, Math.floor((Date.now() - new Date(party.timerUpdatedAt).getTime()) / 1000));
  return base + elapsed;
}

function serializeParty(p, includeMessages = false) {
  const out = {
    _id: String(p._id),
    host:
      p.host && typeof p.host === 'object'
        ? { _id: String(p.host._id), username: p.host.username || 'Host' }
        : { _id: String(p.host), username: 'Host' },
    title: p.title,
    dramaTitle: p.dramaTitle,
    episodeNumber: p.episodeNumber || 1,
    scheduledFor: p.scheduledFor,
    status: p.status,
    notes: p.notes || '',
    timerSeconds: computeLiveTimer(p),
    timerRunning: Boolean(p.timerRunning),
    timerUpdatedAt: p.timerUpdatedAt,
    participantsCount: Array.isArray(p.participants) ? p.participants.length : 0,
    createdAt: p.createdAt,
  };
  if (includeMessages) {
    out.messages = (p.messages || []).slice(-100).map((m) => ({
      _id: String(m._id),
      user: String(m.user),
      username: m.username,
      content: m.content,
      episodeTimestampSec: m.episodeTimestampSec || 0,
      createdAt: m.createdAt,
    }));
  }
  return out;
}

exports.listWatchParties = async (req, res) => {
  try {
    const parties = await WatchParty.find({ status: { $in: ['live', 'upcoming'] } })
      .sort({ status: 1, createdAt: -1 })
      .limit(30)
      .populate('host', 'username')
      .lean();
    res.json({ items: parties.map((p) => serializeParty(p, false)) });
  } catch (err) {
    console.error('listWatchParties error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.createWatchParty = async (req, res) => {
  try {
    const { title, dramaTitle, episodeNumber, status, scheduledFor, notes } = req.body || {};
    const cleanDrama = String(dramaTitle || '').trim().slice(0, 140);
    if (!cleanDrama) return res.status(400).json({ message: 'Drama title is required' });

    const ep = Math.max(parseInt(episodeNumber, 10) || 1, 1);
    const cleanTitle =
      String(title || '').trim().slice(0, 140) || `${cleanDrama} — Ep ${ep} Watch-Along`;

    const party = await WatchParty.create({
      host: req.user.id,
      title: cleanTitle,
      dramaTitle: cleanDrama,
      episodeNumber: ep,
      status: status === 'upcoming' ? 'upcoming' : 'live',
      scheduledFor: scheduledFor ? new Date(scheduledFor) : new Date(),
      notes: String(notes || '').trim().slice(0, 400),
      participants: [req.user.id],
      timerSeconds: 0,
      timerRunning: false,
      timerUpdatedAt: new Date(),
    });

    await party.populate('host', 'username');
    res.status(201).json({ party: serializeParty(party.toObject(), true) });
  } catch (err) {
    console.error('createWatchParty error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.getWatchParty = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid watch-along id' });

    const party = await WatchParty.findByIdAndUpdate(
      id,
      { $addToSet: { participants: req.user.id } },
      { new: true }
    )
      .populate('host', 'username')
      .lean();

    if (!party) return res.status(404).json({ message: 'Watch-along room not found' });
    res.json({ party: serializeParty(party, true) });
  } catch (err) {
    console.error('getWatchParty error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.sendWatchMessage = async (req, res) => {
  try {
    const { id } = req.params;
    const { content } = req.body || {};
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid watch-along id' });

    const text = String(content || '').trim();
    if (!text) return res.status(400).json({ message: 'Message cannot be empty' });

    const party = await WatchParty.findById(id);
    if (!party) return res.status(404).json({ message: 'Watch-along room not found' });
    if (party.status === 'ended') {
      return res.status(400).json({ message: 'This watch-along has ended' });
    }

    const senderUser = await User.findById(req.user.id).select('username').lean();
    const msg = {
      user: req.user.id,
      username: senderUser?.username || 'Fan',
      content: text.slice(0, 500),
      episodeTimestampSec: computeLiveTimer(party),
      createdAt: new Date(),
    };

    party.messages.push(msg);
    if (party.messages.length > 200) {
      party.messages = party.messages.slice(-200);
    }
    await party.save();

    const savedMsg = party.messages[party.messages.length - 1];
    const payload = {
      partyId: String(party._id),
      message: {
        _id: String(savedMsg._id),
        user: String(savedMsg.user),
        username: savedMsg.username,
        content: savedMsg.content,
        episodeTimestampSec: savedMsg.episodeTimestampSec,
        createdAt: savedMsg.createdAt,
      },
    };

    try {
      const io = getIO();
      if (io) io.to(`watchparty:${party._id}`).emit('watchparty_message', payload);
    } catch {}

    res.status(201).json(payload);
  } catch (err) {
    console.error('sendWatchMessage error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.syncWatchTimer = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, seconds, status } = req.body || {};
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid watch-along id' });

    const party = await WatchParty.findById(id);
    if (!party) return res.status(404).json({ message: 'Watch-along room not found' });
    if (String(party.host) !== String(req.user.id) && req.user.role !== 'admin') {
      return res.status(403).json({ message: 'Only the host can control the room timer' });
    }

    if (status === 'live' || status === 'ended') {
      party.status = status;
      if (status === 'ended') {
        party.timerSeconds = computeLiveTimer(party);
        party.timerRunning = false;
      }
    }

    if (action === 'play') {
      party.timerSeconds =
        typeof seconds === 'number' && seconds >= 0 ? Math.floor(seconds) : computeLiveTimer(party);
      party.timerRunning = true;
      party.status = 'live';
    } else if (action === 'pause') {
      party.timerSeconds =
        typeof seconds === 'number' && seconds >= 0 ? Math.floor(seconds) : computeLiveTimer(party);
      party.timerRunning = false;
    } else if (action === 'seek' && typeof seconds === 'number' && seconds >= 0) {
      party.timerSeconds = Math.floor(seconds);
    } else if (action === 'reset') {
      party.timerSeconds = 0;
      party.timerRunning = false;
    }

    party.timerUpdatedAt = new Date();
    await party.save();

    const syncPayload = {
      partyId: String(party._id),
      status: party.status,
      timerSeconds: party.timerSeconds,
      timerRunning: party.timerRunning,
      timerUpdatedAt: party.timerUpdatedAt,
    };

    try {
      const io = getIO();
      if (io) io.to(`watchparty:${party._id}`).emit('watchparty_sync', syncPayload);
    } catch {}

    res.json(syncPayload);
  } catch (err) {
    console.error('syncWatchTimer error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

