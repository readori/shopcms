/**
 * Coarse mobile-browser detection from the User-Agent, used only to pick between
 * a desktop and a mobile payment flow (Alipay page.pay vs wap.pay, WeChat Native
 * vs H5). A wrong guess is harmless: both flows work on both devices.
 */
export function isMobileUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent) return false;
  return /Android|iPhone|iPad|iPod|Mobile|HarmonyOS|Windows Phone|BlackBerry|Opera Mini/i.test(
    userAgent,
  );
}
