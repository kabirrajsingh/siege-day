import { Hono } from 'hono';
import { reddit, redis } from '@devvit/web/server';
import { getTodayUTC } from '../../shared/castles';
import { createDailySiegePost } from '../core/post';

export const scheduler = new Hono();

scheduler.post('/daily-post', async (c) => {
  try {
    const today = getTodayUTC();
    const lockKey = `scheduler:posted:${today}`;
    const existing = await redis.get(lockKey);
    if (existing) {
      return c.json({ status: 'ok', postId: existing, date: today, skipped: true });
    }
    const post = await createDailySiegePost(today);
    await redis.set(lockKey, post.id);
    try {
      await reddit.submitComment({
        id: post.id,
        text: `🏰 **Today's Siege Thread (${today})** — Share your Siege Report below! Did anyone pull off a 1-Shot Collapse?`,
      });
    } catch {
      // Optional pinned comment
    }
    return c.json({ status: 'ok', postId: post.id, date: today });
  } catch (error) {
    console.error('Daily siege scheduler error:', error);
    return c.json({ status: 'error', message: 'Failed to create daily siege post' }, 500);
  }
});
