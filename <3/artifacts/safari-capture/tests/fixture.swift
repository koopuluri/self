import AppKit
import WebKit

// Offline, nonpersistent WebKit fixture. No external page and no Safari profile or enablement.
final class Fixture: NSObject, WKNavigationDelegate {
    let view: WKWebView, source: String
    init(_ source: String) {
        self.source = source
        let config = WKWebViewConfiguration(); config.websiteDataStore = .nonPersistent()
        self.view = WKWebView(frame:NSRect(x:0,y:0,width:700,height:600),configuration:config)
        super.init(); view.navigationDelegate = self
    }
    func run() {
        view.loadHTMLString("""
        <nav>NAVSECRET</nav><main><h1>Article</h1><p>Words <a href='/next?q=NOPE#part'>Next</a></p><div hidden>HIDDEN</div><form><input value='TYPED'><button>SUBMIT</button></form><div contenteditable>EDITED</div><table><tr><td>balance</td><td>42</td></tr></table><div style='height:1800px'></div><p>BELOW</p></main>
        """, baseURL:URL(string:"https://fixture.invalid/a"))
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.evaluateJavaScript(source + """
        ;(() => {
          const html = Trail.parts(document).join('');
          const assert = (v,msg) => {if(!v) throw new Error(msg)};
          assert(html.includes('<h1>Article</h1>') && html.includes('<td>42</td>') && html.includes('<a href="https://fixture.invalid/next">Next</a>'),html);
          assert(!/NAVSECRET|HIDDEN|TYPED|SUBMIT|EDITED|BELOW|NOPE/.test(html),html);
          const click = el => Trail.click({composedPath:()=>[el]},document);
          assert(click(document.querySelector('input'))===null,'input click');
          assert(click(document.querySelector('a')).url==='https://fixture.invalid/next','clean click');
          for(const u of ['https://a.invalid/login','https://a.invalid/?access_token=x','http://u:p@a.invalid','https://a.invalid/1234567890abcdef1234567890abcdef','javascript:foo']) assert(!Trail.clean(u),u);
          assert(Trail.clean('https://app.mercury.com/dashboard?ref=abc')==='https://app.mercury.com/dashboard','dashboard');
          assert(!Trail.sensitive(document),'ordinary doc'); document.querySelector('input').type='password'; assert(Trail.sensitive(document),'credential overlay'); return 'ok';
        })()
        """) { value, error in
            if let error = error { fputs("WebKit fixture failed: \(error)\n",stderr); exit(1) }; print("WebKit fixture: \(value ?? "no result")"); exit(value as? String == "ok" ? 0:1)
        }
    }
}
@main struct Test {
    static func main() throws {
        let directory=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:false)
        let id=UUID().uuidString, start:Int64=1700000000000
        var obj:[String:Any]=["id":id,"start":start,"url":"https://fixture.invalid/a","foregroundMs":2000,"blocks":["<p>test</p>"],"clicks":[],"truncated":false]
        try writeRecord("save",obj,directory:directory); obj["foregroundMs"]=4000; try writeRecord("save",obj,directory:directory)
        let files=try FileManager.default.contentsOfDirectory(at:directory,includingPropertiesForKeys:nil); precondition(files.count==1)
        let lines=try String(contentsOf:files[0],encoding:.utf8).split(separator:"\n"); precondition(lines.count==2 && lines[1].contains("4000"))
        obj["url"]="https://fixture.invalid/?token=x"; do {try writeRecord("save",obj,directory:directory); exit(1)} catch {}
        try writeRecord("discard",obj,directory:directory); let empty=try FileManager.default.contentsOfDirectory(atPath:directory.path); precondition(empty.isEmpty); try FileManager.default.removeItem(at:directory); print("native record fixture: ok")
        _ = NSApplication.shared; let fixture=Fixture(try String(contentsOfFile:CommandLine.arguments[1],encoding:.utf8)); fixture.run()
        DispatchQueue.main.asyncAfter(deadline:.now()+20){fputs("fixture timed out\n",stderr); exit(1)}; withExtendedLifetime(fixture){RunLoop.main.run()}
    }
}
