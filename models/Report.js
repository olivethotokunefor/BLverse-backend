const mongoose = require('mongoose');

const reportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: {
      type: String,
      enum: ['post', 'comment', 'drama_comment', 'work', 'user', 'message'],
      required: true,
    },
    targetId: { type: String, required: true, trim: true },
    targetOwner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reason: {
      type: String,
      enum: [
        'spam',
        'harassment',
        'hate_speech',
        'nsfw_untagged',
        'spoilers_untagged',
        'misinformation',
        'other',
      ],
      default: 'other',
    },
    details: { type: String, trim: true, maxlength: 1000, default: '' },
    status: {
      type: String,
      enum: ['open', 'reviewed', 'dismissed', 'actioned'],
      default: 'open',
      index: true,
    },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

reportSchema.index({ reporter: 1, targetType: 1, targetId: 1 });
reportSchema.index({ status: 1, createdAt: -1 });

module.exports = mongoose.model('Report', reportSchema);

