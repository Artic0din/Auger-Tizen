// Picks the bundle this TV can run: the Tizen 8.0 one, or the one lowered for Tizen 5.0 to 7.0.
// Plain ES5, because Tizen 5.0's Chromium 63 has to read this file.
(function () {
    "use strict";
    var modern = false;
    try {
        // `:has()` (Chromium 105) is the newest thing the Tizen 8.0 bundle needs.
        modern = typeof Object.hasOwn === "function"
            && typeof AbortSignal.prototype.throwIfAborted === "function"
            && CSS.supports("selector(:has(*))");
    } catch (error) {
        // Chromium 63 has no AbortSignal to ask.
    }
    // Written, not appended: the browser holds its first paint for a stylesheet the parser met, so the splash is never unstyled.
    document.write(modern
        ? '<link rel="stylesheet" href="js/main.css"><script defer src="js/main.js"><\/script>'
        : '<link rel="stylesheet" href="js/main-legacy.css"><script defer src="js/legacy-dom.js"><\/script><script defer src="js/main-legacy.js"><\/script>');
})();
