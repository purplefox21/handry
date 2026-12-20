// Handry · © 2026 Berat Olekli (purplefox) · github.com/purplefox21/handry
// Experiment (S18, "göze sor"): a chess position as a picture, drawn with the Mac's own font (Apple Symbols: the
// Unicode chess glyphs ♔♕♖♗♘♙ / ♚♛♜♝♞♟) on a coloured 8×8 board. No font or image file is added to the repo.
// Usage: swiftc -O chess.swift -o /tmp/chess && echo "<FEN board part>" | /tmp/chess out.png
import Foundation
import CoreGraphics
import CoreText
import ImageIO
import UniformTypeIdentifiers

let args = CommandLine.arguments
guard args.count >= 2 else { FileHandle.standardError.write("usage: chess out.png < fen\n".data(using: .utf8)!); exit(2) }
let fen = (readLine() ?? "").trimmingCharacters(in: .whitespaces).split(separator: " ").first.map(String.init) ?? ""
let glyph: [Character: String] = ["K": "♔", "Q": "♕", "R": "♖", "B": "♗", "N": "♘", "P": "♙", "k": "♚", "q": "♛", "r": "♜", "b": "♝", "n": "♞", "p": "♟"]

let sq = 80, pad = 30, size = sq * 8 + pad * 2
let space = CGColorSpaceCreateDeviceRGB()
guard let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { exit(1) }
ctx.setFillColor(CGColor(red: 0.18, green: 0.17, blue: 0.16, alpha: 1))
ctx.fill(CGRect(x: 0, y: 0, width: size, height: size))
let light = CGColor(red: 0.93, green: 0.93, blue: 0.82, alpha: 1), dark = CGColor(red: 0.46, green: 0.59, blue: 0.34, alpha: 1)
let font = CTFontCreateWithName("Apple Symbols" as CFString, 72, nil)
let rows = fen.split(separator: "/")
for r in 0..<8 {
  var c = 0
  let row = r < rows.count ? Array(rows[r]) : []
  // the board's squares (row 0 = rank 8 at the top; CoreGraphics' y goes up)
  for f in 0..<8 {
    ctx.setFillColor((r + f) % 2 == 0 ? light : dark)
    ctx.fill(CGRect(x: pad + f * sq, y: size - pad - (r + 1) * sq, width: sq, height: sq))
  }
  for ch in row {
    if let n = ch.wholeNumberValue { c += n; continue }
    guard let g = glyph[ch], c < 8 else { c += 1; continue }
    let attr = NSAttributedString(string: g, attributes: [kCTFontAttributeName as NSAttributedString.Key: font, kCTForegroundColorAttributeName as NSAttributedString.Key: CGColor(red: 0, green: 0, blue: 0, alpha: 1)])
    let line = CTLineCreateWithAttributedString(attr)
    let b = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
    let x = CGFloat(pad + c * sq) + (CGFloat(sq) - b.width) / 2 - b.minX
    let y = CGFloat(size - pad - (r + 1) * sq) + (CGFloat(sq) - b.height) / 2 - b.minY
    ctx.textPosition = CGPoint(x: x, y: y)
    CTLineDraw(line, ctx)
    c += 1
  }
}
guard let img = ctx.makeImage(), let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(dest, img, nil)
exit(CGImageDestinationFinalize(dest) ? 0 : 1)
