import Foundation
import NaturalLanguage
struct Row:Codable {let key:String;let text:String}
let model=NLEmbedding.sentenceEmbedding(for:.english)!
while let line=readLine() {let row=try JSONDecoder().decode(Row.self,from:Data(line.utf8));let v=model.vector(for:row.text) ?? [];let data=v.map(Float.init).withUnsafeBytes{Data($0)};print(row.key+"\t"+data.base64EncodedString())}
