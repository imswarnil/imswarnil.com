/**
 * The owner's side: approve, hide, tick off, delete a person (decide in core.mjs). It has no
 * address on the internet. The console calls it by name, so the decision and its emails happen in
 * one place, and nothing has to watch the table in between.
 */
import { common } from './api.mjs';
import { decide } from './core.mjs';

/** @type {import('./core.mjs').DeskDeps | undefined} */
let deps;

/** @param {Record<string, unknown>} order */
export const handler = (order) => decide(order, (deps ??= common()));
