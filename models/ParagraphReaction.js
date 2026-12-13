const mongoose = require('mongoose');

const paragraphReactionSchema = new mongoose.Schema(
  {
    work: { type: mongoose.Schema.Types.ObjectId, ref: 'Work', required: true, index: true },
    chapterNumber: { type: Number, required: true, min: 1 },
    paragraphIndex: { type: Number, required: true, min: 0 },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    reactionType: {
      type: String,
      enum: ['love', 'swoon', 'angst', 'funny', 'gasp'],
      required: true,
    },
  },
  { timestamps: true }
);

paragraphReactionSchema.index(
  { work: 1, chapterNumber: 1, paragraphIndex: 1, user: 1, reactionType: 1 },
  { unique: true }
);

module.exports = mongoose.model('ParagraphReaction', paragraphReactionSchema);

