const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const {
  listMyBingoCards,
  createBingoCard,
  toggleBingoCell,
  deleteBingoCard,
} = require('../controllers/bingoController');

router.use(protect);

router.get('/', listMyBingoCards);
router.post('/', createBingoCard);
router.post('/:id/toggle', toggleBingoCell);
router.delete('/:id', deleteBingoCard);

module.exports = router;

