import { query } from './db.js';

// Always added after a per-user style, so the style cannot override these
const LIMITS = 'Keep any teasing light and still answer the question. No abuse or slurs, and no jokes about religion, caste, body, looks, disability or family. If the user seems upset, asks something serious, or asks you to stop, drop the style and just help.';

export async function instructionsFor(user) {
  const row = (await query("SELECT value FROM app_settings WHERE key = 'instructions'")).rows[0];
  let extra = row?.value ? `\n${row.value}` : '';
  if (user.custom_instruction) extra += `\nStyle for this user: ${user.custom_instruction}\n${LIMITS}`;
  if (user.own_instruction) extra += `\nUser preferences: ${user.own_instruction}\n${LIMITS}`;
  return extra;
}
