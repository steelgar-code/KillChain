/**
 * Installing and offline play in a real browser (DESIGN.md 6.28): the build is
 * accepted as an installable app, opens and plays without a network, and the
 * one question on Android appears.
 */
import { devices, expect, test } from '@playwright/test';
import { endTurn, freshGame, keyed, place, startWave, trackErrors, view } from './helpers.ts';

test('the browser accepts the game as an app', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  const devtools = await page.context().newCDPSession(page);
  const manifest = await devtools.send('Page.getAppManifest');
  expect(manifest.url).toContain('manifest.webmanifest');
  expect(manifest.errors).toEqual([]);
  const { installabilityErrors } = await devtools.send('Page.getInstallabilityErrors');
  // The test window is a private one, where nothing can be installed.
  expect(installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito')).toEqual(
    [],
  );
});

test('opens and plays without a network, in both languages', async ({ page, context }) => {
  const errors = trackErrors(page);
  await freshGame(page, 'e2e-offline');
  await keyed(page, 'plan-wave').click();
  // Wait until the worker has stored the build and answers for this page.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await context.setOffline(true);
  // There is really no network: a file that is not part of the build cannot be loaded.
  expect(await page.evaluate(() => fetch('./not-there.txt').catch(() => 'offline'))).toBe(
    'offline',
  );
  errors.length = 0;
  await page.goto('/?seed=e2e-offline');
  await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
  // The game goes on where it was, and can be played.
  await place(page, 'fpv', 5, 9);
  await startWave(page);
  await endTurn(page);
  expect(await view(page)).toMatchObject({ phase: 'wave', turn: 2 });
  await keyed(page, 'menu').click();
  await keyed(page, 'lang-uk').click();
  await expect(page.getByRole('heading', { name: 'Меню' })).toBeVisible();
  // The fonts of both languages and the drawn pieces are stored, too.
  const fonts = await page.evaluate(async () => {
    const wanted = ['600 14px Barlow', '600 14px "Fira Sans Condensed"'];
    const faces = await Promise.all(wanted.map((f) => document.fonts.load(f, 'Aя')));
    return faces.map((x) => x.length > 0);
  });
  expect(fonts).toEqual([true, true]);
  expect(errors).toEqual([]);
});

test.describe('on an Android phone', () => {
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = devices['Pixel 7'];
  test.use({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });

  test('asks once to install the game', async ({ page }) => {
    await freshGame(page, 'e2e-install');
    // Chromium sends this event only outside of private windows.
    const offer = (): Promise<void> =>
      page.evaluate(() => {
        const ev = new Event('beforeinstallprompt', { cancelable: true });
        window.dispatchEvent(Object.assign(ev, { prompt: () => Promise.resolve() }));
      });
    const card = page.getByTestId('install');
    await offer();
    await expect(card).toHaveCount(0); // the briefing is open
    await keyed(page, 'plan-wave').click();
    await expect(card).toBeVisible();
    await keyed(page, 'install-later').click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await page.waitForFunction(() => window.__KILLCHAIN__ !== undefined);
    await offer();
    await keyed(page, 'menu').click();
    await expect(keyed(page, 'install')).toBeVisible();
    await expect(card).toHaveCount(0);
  });
});
