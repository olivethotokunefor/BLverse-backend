const mongoose = require('mongoose');

const pollOptionSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, trim: true, maxlength: 100 },
    votes: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
  },
  { _id: true }
);

const communityPostSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
    },
    tags: {
      type: [String],
      default: [],
      index: true,
    },
    category: {
      type: String,
      enum: ['discussion', 'rec', 'fanart', 'question', 'news', 'meme'],
      default: 'discussion',
      index: true,
    },
    hasSpoiler: {
      type: Boolean,
      default: false,
    },
    spoilerLabel: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    poll: {
      question: { type: String, trim: true, maxlength: 220 },
      options: { type: [pollOptionSchema], default: undefined },
      endsAt: { type: Date, default: null },
    },
    likesCount: {
      type: Number,
      default: 0,
    },
    mediaUrl: {
      type: String,
    },
  },
  { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } }
);

communityPostSchema.index({ createdAt: -1, _id: -1 });

module.exports = mongoose.model('CommunityPost', communityPostSchema);
