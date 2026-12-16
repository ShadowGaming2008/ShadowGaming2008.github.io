// Cookie choice. Microsoft Clarity is only loaded after the visitor clicks Allow.
// A plain script, shared by the hub, the games and the privacy page.
(function () {
    var KEY = 'hub.cookies', ID = 'zu6xvcxe08', loaded = false, box = null;
    function read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }

    function load() {
        if (loaded) return;
        loaded = true;
        window.clarity = window.clarity || function () { (window.clarity.q = window.clarity.q || []).push(arguments); };
        window.clarity('consentv2', { ad_Storage: 'denied', analytics_Storage: 'granted' });
        var s = document.createElement('script');
        s.async = true; s.src = 'https://www.clarity.ms/tag/' + ID;
        document.head.appendChild(s);
    }
    function unload() {
        if (loaded && window.clarity) { window.clarity('consent', false); window.clarity('stop'); }
        ['_clck', '_clsk'].forEach(function (n) {
            ['', ';domain=' + location.hostname, ';domain=.' + location.hostname].forEach(function (d) { document.cookie = n + '=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/' + d; });
        });
    }
    function apply(v) { if (v === 'yes') load(); else if (v === 'no') unload(); }
    function set(yes) {
        try { localStorage.setItem(KEY, yes ? 'yes' : 'no'); } catch (e) {}
        apply(yes ? 'yes' : 'no');
        close();
    }
    function close() { if (box) box.remove(); box = null; }

    function ask() {
        if (box) return;
        if (!document.getElementById('cookie-css')) {
            var css = document.createElement('style');
            css.id = 'cookie-css';
            // A slim bar, so it stays clear of forms and cards. The hub turns it into a corner card once you are signed in.
            css.textContent = '.cookie-ask{position:fixed;z-index:120;left:0;right:0;bottom:6px;margin:0 auto;box-sizing:border-box;width:fit-content;max-width:calc(100vw - 16px);display:flex;align-items:center;gap:8px 16px;padding:5px 6px 5px 14px;border-radius:10px;background:#111214;color:#dbdee1;border:1px solid #3f4147;box-shadow:0 4px 16px rgba(0,0,0,.4);font:400 13px/1.35 "Noto Sans",system-ui,"Segoe UI",sans-serif;text-align:left}'
                + '.cookie-ask p{margin:0}.cookie-ask a{color:#4cb6ff}'
                + '.cookie-ask div{display:flex;flex:none;gap:6px}.cookie-ask button{flex:1;height:32px;min-width:76px;margin:0;padding:0 12px;border:0;border-radius:7px;background:#404249;color:#fff;font:500 13px "Noto Sans",system-ui,"Segoe UI",sans-serif;cursor:pointer;transition:transform .16s cubic-bezier(.23,1,.32,1),background-color .15s ease}'
                + '.cookie-ask button:hover{background:#4e5058}.cookie-ask button:active{transform:scale(.97)}.cookie-ask button:focus-visible,.cookie-ask a:focus-visible{outline:2px solid #4cb6ff;outline-offset:2px}'
                + '@media(max-width:640px){.cookie-ask{flex-wrap:wrap;padding:10px 12px}.cookie-ask div{width:100%}}'
                + '@media(prefers-reduced-motion:no-preference){.cookie-ask{animation:cookie-in .3s cubic-bezier(.23,1,.32,1)}}@keyframes cookie-in{from{opacity:0;transform:translateY(12px)}}';
            document.head.appendChild(css);
        }
        box = document.createElement('section');
        box.className = 'cookie-ask';
        box.setAttribute('aria-label', 'Cookies');
        box.innerHTML = '<p>Can we use Microsoft Clarity cookies to see how the site is used? Page text stays hidden. <a href="/privacy.html" target="_blank" rel="noopener">Privacy policy</a></p><div><button type="button" data-no>Decline</button><button type="button" data-yes>Allow</button></div>';
        box.querySelector('[data-no]').onclick = function () { set(false); };
        box.querySelector('[data-yes]').onclick = function () { set(true); };
        document.body.appendChild(box);
    }

    window.cookieChoice = { get: read, set: set, ask: ask };
    apply(read());
    // Another tab, or the hub around an embedded game, changed the answer.
    window.addEventListener('storage', function (e) { if (e.key === KEY) { apply(e.newValue); if (e.newValue) close(); } });

    function ready() {
        document.querySelectorAll('[data-cookie-choice]').forEach(function (b) { b.addEventListener('click', ask); });
        // Games inside the hub leave the question to the hub.
        if (window.top === window.self && !read()) ask();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
})();
