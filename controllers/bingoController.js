const mongoose = require('mongoose');
const BingoCard = require('../models/BingoCard');

const BL_TROPE_POOL = [
  'Rain Confession',
  'Only One Bed',
  'Fake Dating',
  'Rooftop Heart-to-Heart',
  'Guitar / Song Serenade',
  'Sponge Bath / Fever Care',
  'Jealous Stare Across the Room',
  'Forehead Touch',
  'Childhood Friends Reunited',
  'Convenience Store Ice Cream',
  'Stumble & Dramatic Catch',
  'Sharing One Umbrella',
  'Drunk Honesty',
  'Secret Crush Exposed',
  'Enemies Forced toPartner Up',
  'Home-Cooked Meal',
  'Locker Room / Dorm Tension',
  'Matching Rings or Bracelets',
  'Airport / Last-Minute Chase',
  'Necktie Adjustment',
  'Protective Step In-Between',
  'Wiping Food Off Cheek',
  'Time Skip Reunion',
  'Piggyback Ride',
  'Overheard Conversation',
  'First Kiss Interrupted',
  'Silent Hand-Hold Under Table',
  'Guitar / Music Club Drama',
  'Supportive Best Friend Wingman',
  'Beach Episode',
  'Flashback Origin Story',
  'Back Hug from Behind',
  'University Gear / Engineering Jacket',
  'Tears in Episode 11',
  'Misunderstanding Cleared in 5 Mins',
  'Post-Credits Domestic Scene',
];

function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function countBingoLines(cells) {
  if (!Array.isArray(cells) || cells.length !== 25) return 0;
  const isChecked = (idx) => Boolean(cells[idx]?.checked);
  let lines = 0;

  // 5 rows
  for (let r = 0; r < 5; r++) {
    if ([0, 1, 2, 3, 4].every((c) => isChecked(r * 5 + c))) lines++;
  }
  // 5 cols
  for (let c = 0; c < 5; c++) {
    if ([0, 1, 2, 3, 4].every((r) => isChecked(r * 5 + c))) lines++;
  }
  // 2 diagonals
  if ([0, 6, 12, 18, 24].every(isChecked)) lines++;
  if ([4, 8, 12, 16, 20].every(isChecked)) lines++;

  return lines;
}

function generateCells() {
  const picked = shuffle(BL_TROPE_POOL).slice(0, 24);
  const cells = [];
  let tropeIdx = 0;
  for (let i = 0; i < 25; i++) {
    if (i === 12) {
      cells.push({
        index: 12,
        text: 'FREE SPACE (BL Magic)',
        checked: true,
        isFree: true,
      });
    } else {
      cells.push({
        index: i,
        text: picked[tropeIdx++],
        checked: false,
        isFree: false,
      });
    }
  }
  return cells;
}

exports.listMyBingoCards = async (req, res) => {
  try {
    const cards = await BingoCard.find({ user: req.user.id })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();
    res.json({ items: cards });
  } catch (err) {
    console.error('listMyBingoCards error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.createBingoCard = async (req, res) => {
  try {
    const dramaTitle =
      String(req.body?.dramaTitle || '').trim().slice(0, 140) || 'General BL Marathon';
    const cells = generateCells();
    const card = await BingoCard.create({
      user: req.user.id,
      dramaTitle,
      cells,
      bingoLinesCount: 0,
    });
    res.status(201).json({ card });
  } catch (err) {
    console.error('createBingoCard error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.toggleBingoCell = async (req, res) => {
  try {
    const { id } = req.params;
    const index = parseInt(req.body?.index, 10);
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid card id' });
    if (isNaN(index) || index < 0 || index > 24) {
      return res.status(400).json({ message: 'Cell index must be 0-24' });
    }

    const card = await BingoCard.findById(id);
    if (!card) return res.status(404).json({ message: 'Bingo card not found' });
    if (String(card.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    const cell = card.cells[index];
    if (!cell) return res.status(400).json({ message: 'Cell not found' });
    if (!cell.isFree) {
      cell.checked = !cell.checked;
    }
    card.bingoLinesCount = countBingoLines(card.cells);
    await card.save();

    res.json({ card });
  } catch (err) {
    console.error('toggleBingoCell error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

exports.deleteBingoCard = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ message: 'Invalid card id' });

    const card = await BingoCard.findById(id);
    if (!card) return res.status(404).json({ message: 'Bingo card not found' });
    if (String(card.user) !== String(req.user.id)) {
      return res.status(403).json({ message: 'Not authorized' });
    }

    await BingoCard.deleteOne({ _id: id });
    res.json({ ok: true });
  } catch (err) {
    console.error('deleteBingoCard error:', err);
    res.status(500).json({ message: 'Server error' });
  }
};

