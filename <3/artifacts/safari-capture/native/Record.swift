import Foundation

struct CaptureError: Error {}
struct Click: Codable {
    let at: Int64; let label: String?; let url: String?
}
struct Visit: Codable {
    let id: UUID; let start: Int64; let url: String; let foregroundMs: Int64
    let blocks: [String]; let clicks: [Click]; let truncated: Bool
}
struct Key: Codable { let id: UUID; let start: Int64 }
struct Header: Codable { let version: Int; let id: UUID; let start: Int64; let url: String }
struct Content: Codable { let foregroundMs: Int64; let html: String; let clicks: [Click]; let truncated: Bool }
func webURL(_ s: String) -> Bool {
    guard s.utf8.count <= 4096, let u = URLComponents(string:s), ["https","http"].contains(u.scheme), u.host != nil,
          u.user == nil, u.password == nil, u.query == nil, u.fragment == nil else { return false }; return true
}
func writeRecord(_ action: String, _ object: Any, directory: URL) throws {
    let data = try JSONSerialization.data(withJSONObject:object)
    guard data.count <= 1500000 else { throw CaptureError() }
    let k = try JSONDecoder().decode(Key.self, from:data)
    guard (1000000000000...9999999999999).contains(k.start) else { throw CaptureError() }
    let out = directory.appendingPathComponent("\(k.start)-\(k.id.uuidString.lowercased()).jsonl")
    if action == "discard" { if FileManager.default.fileExists(atPath:out.path) { try FileManager.default.removeItem(at:out) }; return }
    let v = try JSONDecoder().decode(Visit.self,from:data)
    guard action == "save", webURL(v.url), v.foregroundMs >= 0, v.blocks.count <= 5000, v.clicks.count <= 1000,
          v.blocks.reduce(0,{$0+$1.utf8.count}) <= 480000,
          v.clicks.allSatisfy({ ($0.url.map(webURL) ?? true) && ($0.label?.utf8.count ?? 0) <= 640 }) else { throw CaptureError() }
    let encoder = JSONEncoder(); encoder.outputFormatting = [.withoutEscapingSlashes,.sortedKeys]
    var bytes = try encoder.encode(Header(version:1,id:v.id,start:v.start,url:v.url)); bytes.append(10)
    bytes += try encoder.encode(Content(foregroundMs:v.foregroundMs,html:v.blocks.joined(separator:"\n"),clicks:v.clicks,truncated:v.truncated)); bytes.append(10)
    // Atomic replacement also makes the header safe to read while Safari is still foreground.
    try bytes.write(to:out,options:.atomic)
}
