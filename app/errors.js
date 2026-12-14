// Prints errors that stop the app from starting, because the TV shows no console. Once the app is up,
// errors go to the on-screen log instead, which Settings, Diagnostics turns on and off.
// Plain ES5 and loaded first, so it still works when main.js does not.
(function () {
    var box;
    function show(text) {
        if (!document.body) return;
        var screen = document.getElementById("screen");
        if (!box && screen && screen.firstElementChild && !document.querySelector(".sauger-startup-splash")) return;
        if (!box) {
            box = document.createElement("pre");
            var s = box.style;
            s.position = "fixed"; s.left = "0"; s.bottom = "0"; s.width = "100%"; s.maxHeight = "40%";
            s.overflow = "hidden"; s.margin = "0"; s.padding = "12px"; s.zIndex = "2147483647";
            s.background = "#600"; s.color = "#fff"; s.fontSize = "20px"; s.whiteSpace = "pre-wrap";
            s.pointerEvents = "none";
            document.body.appendChild(box);
        }
        var lines = (box.textContent + text + "\n").split("\n");
        box.textContent = lines.slice(-13).join("\n");
    }
    window.addEventListener("error", function (e) {
        if (e.message) show(e.message + " @ " + String(e.filename).split("/").pop() + ":" + e.lineno + ":" + e.colno);
        // A picture that fails to load is the app's to handle; only a missing script or stylesheet is shown.
        else if (e.target && /^(SCRIPT|LINK)$/.test(e.target.tagName)) show("Failed to load " + (e.target.src || e.target.href).split("?")[0].split("/").pop());
    }, true);
    window.addEventListener("unhandledrejection", function (e) {
        var r = e.reason;
        show("Unhandled: " + (r && (r.stack || r.message) || r));
    });
}());
