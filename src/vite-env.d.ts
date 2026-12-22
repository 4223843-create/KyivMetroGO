// Типи для перевірки JS (npm run typecheck): змінні, які підставляє Vite,
// і спільні назви типів для JSDoc.
/// <reference types="vite/client" />
declare const __BUILD_DATE__: string;
declare const __PLAY_BUILD__: boolean;

/**
 * Запис із JSON (станція, напрямок, вихід, позиція, правка): звичайний об'єкт,
 * поля якого окремо не описано. Просте «object» у JSDoc означає об'єкт узагалі
 * без полів (TypeScript 7), тож будь-яке звернення до поля дає помилку.
 */
type JsonObject = Record<string, any>;
