import { Router } from 'express';
import {
  getCalendarFeedUrl,
  getIcsFeed,
  rotateCalendarFeedToken,
} from '../controllers/calendarController.js';
import { requireAuth } from '../middleware/auth.js';

const router = Router();

router.get('/feed-url', requireAuth, getCalendarFeedUrl);
router.post('/feed-token/rotate', requireAuth, rotateCalendarFeedToken);

router.get('/feed/:userId.ics', getIcsFeed);
router.get('/feed/:userId', getIcsFeed);

export default router;