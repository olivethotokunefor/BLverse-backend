const mongoose = require('mongoose');

const watchlistEntrySchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    tmdbId: {
      type: Number,
      required: true,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    posterPath: {
      type: String,
      default: '',
    },
    status: {
      type: String,
      enum: ['watching', 'want_to_watch', 'completed', 'dropped'],
      default: 'want_to_watch',
    },
    rating: {
      type: Number,
      min: 0,
      max: 10,
      default: 0,
    },
    episodesWatched: {
      type: Number,
      min: 0,
      default: 0,
    },
    totalEpisodes: {
      type: Number,
      min: 0,
      default: 0,
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
      default: '',
    },
  },
  { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } }
);

watchlistEntrySchema.index({ user: 1, tmdbId: 1 }, { unique: true });
watchlistEntrySchema.index({ user: 1, updatedAt: -1 });
watchlistEntrySchema.index({ tmdbId: 1, status: 1 });

module.exports = mongoose.model('WatchlistEntry', watchlistEntrySchema);

