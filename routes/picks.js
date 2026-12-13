const express = require('express');
const router = express.Router();
const { getEditorsPicks, recommendDramas } = require('../controllers/picksController');

// Public/optional-auth curated picks enriched with cached TMDB posters
router.get('/', getEditorsPicks);
router.post('/recommend', recommendDramas);

module.exports = router;
