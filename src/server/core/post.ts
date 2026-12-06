import { context, reddit, redis } from '@devvit/web/server';
import { getDailySiege, getTodayUTC, SKY_THEMES } from '../../shared/castles';
import type { CustomCastleDef } from '../../shared/types';

export const createDailySiegePost = async (dateStr?: string) => {
  const date = dateStr ?? getTodayUTC();
  const daily = getDailySiege(date);
  const theme = SKY_THEMES[daily.theme];

  const post = await reddit.submitCustomPost({
    title: `🏰 SIEGE DAY #${daily.dayNumber} — ${daily.castle.name} (${theme.name})`,
    postData: {
      mode: 'daily',
      date,
      dayNumber: daily.dayNumber,
      theme: daily.theme,
    },
  });

  await redis.set(`post:${post.id}:meta`, JSON.stringify({ mode: 'daily', date }));
  return post;
};

export const createCustomCastlePost = async (custom: CustomCastleDef) => {
  const theme = SKY_THEMES[custom.theme];
  const post = await reddit.submitCustomPost({
    title: `⚔️ SIEGE DAY Architect: "${custom.name}" by u/${custom.creator} (${theme.name})`,
    runAs: 'USER',
    userGeneratedContent: {
      text: `${custom.name} — ${custom.blocks.length} blocks, ${custom.crownCount} crowns (${theme.name})`,
    },
    postData: {
      mode: 'custom',
      customCastleId: custom.id,
      creator: custom.creator,
      theme: custom.theme,
    },
  });

  await Promise.all([
    redis.set(`custom:${custom.id}`, JSON.stringify(custom)),
    redis.set(`post:${post.id}:meta`, JSON.stringify({ mode: 'custom', customCastleId: custom.id })),
  ]);

  return {
    post,
    postUrl: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
  };
};
