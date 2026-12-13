const express = require('express');
const router = express.Router();
const { getEditorsPicks } = require('../controllers/picksController');

// Public/optional-auth curated picks enriched with cached TMDB posters
router.get('/', getEditorsPicks);

module.exports = router;

