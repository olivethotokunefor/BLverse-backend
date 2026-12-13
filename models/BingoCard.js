const mongoose = require('mongoose');

const bingoCellSchema = new mongoose.Schema(
  {
    index: { type: Number, required: true },
    text: { type: String, required: true },
    checked: { type: Boolean, default: false },
    isFree: { type: Boolean, default: false },
  },
  { _id: false }
);

const bingoCardSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    dramaTitle: { type: String, trim: true, maxlength: 140, default: 'General BL Marathon' },
    cells: { type: [bingoCellSchema], default: [] },
    bingoLinesCount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

bingoCardSchema.index({ user: 1, createdAt: -1 });

module.exports = mongoose.model('BingoCard', bingoCardSchema);

