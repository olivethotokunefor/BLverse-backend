const mongoose = require('mongoose');

const dramaCommentSchema = new mongoose.Schema(
  {
    tmdbId: {
      type: String,
      required: true,
      index: true,
      trim: true,
    },
    dramaTitle: {
      type: String,
      default: '',
      trim: true,
    },
    parent: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'DramaComment',
      default: null,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    content: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    episodeNumber: {
      type: Number,
      min: 1,
      max: 500,
      default: null,
    },
    hasSpoiler: {
      type: Boolean,
      default: false,
    },
    likedBy: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }],
      default: [],
    },
    likesCount: {
      type: Number,
      default: 0,
    },
  },
  { timestamps: true }
);

dramaCommentSchema.index({ tmdbId: 1, createdAt: 1 });
dramaCommentSchema.index({ parent: 1 });

module.exports = mongoose.model('DramaComment', dramaCommentSchema);

