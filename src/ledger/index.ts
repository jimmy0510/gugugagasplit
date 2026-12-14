/**
 * 帳務防竄改（簽名修改紀錄）。
 *
 * 這一層和 domain 一樣是純邏輯：不 import React Native、Expo 或 Supabase，
 * 所以 Android、網頁、測試跑的是同一份。私鑰怎麼存、修訂怎麼同步，
 * 在 src/data 那一層。
 */
export * from './canonical';
export * from './crypto';
export * from './revision';
export * from './bodies';
export * from './analyze';
export * from './safety-code';
export * from './writer';
