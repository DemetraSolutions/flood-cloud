/// SHA-256 (FIPS 180-4) and HMAC-SHA-256 (RFC 2104), written in the library so
/// that it has no runtime dependency.
///
/// **Dart VM only** (it relies on 64-bit integers; it is not meant for
/// JavaScript targets).
///
/// Used by the rule of the QR codes of the tables (`doc/Store-API.md` §4.19).
/// Tested with the official vectors (FIPS 180-4 examples, RFC 4231).
library;

import 'dart:typed_data';

/// Size in bytes of a SHA-256 digest.
const sha256DigestBytes = 32;

const _blockBytes = 64;
const _mask = 0xffffffff;

const List<int> _k = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, //
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

int _rotr(int x, int n) => ((x >> n) | (x << (32 - n))) & _mask;

/// The SHA-256 digest of [message] (32 bytes).
Uint8List sha256(List<int> message) {
  final h = Uint32List.fromList(const [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, //
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  // Padding: 0x80, zeros, then the length in bits as a 64-bit big-endian.
  final padded = (message.length + 9 + _blockBytes - 1) ~/ _blockBytes;
  final data = Uint8List(padded * _blockBytes)
    ..setRange(0, message.length, message);
  data[message.length] = 0x80;
  final bits = message.length * 8;
  for (var i = 0; i < 8; i++) {
    data[data.length - 1 - i] = (bits >> (8 * i)) & 0xff;
  }
  final words = ByteData.sublistView(data);
  final w = Uint32List(64);
  for (var offset = 0; offset < data.length; offset += _blockBytes) {
    for (var t = 0; t < 16; t++) {
      w[t] = words.getUint32(offset + t * 4);
    }
    for (var t = 16; t < 64; t++) {
      final s0 = _rotr(w[t - 15], 7) ^ _rotr(w[t - 15], 18) ^ (w[t - 15] >> 3);
      final s1 = _rotr(w[t - 2], 17) ^ _rotr(w[t - 2], 19) ^ (w[t - 2] >> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) & _mask;
    }
    var a = h[0], b = h[1], c = h[2], d = h[3];
    var e = h[4], f = h[5], g = h[6], hh = h[7];
    for (var t = 0; t < 64; t++) {
      final s1 = _rotr(e, 6) ^ _rotr(e, 11) ^ _rotr(e, 25);
      final ch = (e & f) ^ (~e & _mask & g);
      final t1 = (hh + s1 + ch + _k[t] + w[t]) & _mask;
      final s0 = _rotr(a, 2) ^ _rotr(a, 13) ^ _rotr(a, 22);
      final maj = (a & b) ^ (a & c) ^ (b & c);
      final t2 = (s0 + maj) & _mask;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) & _mask;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) & _mask;
    }
    h[0] = (h[0] + a) & _mask;
    h[1] = (h[1] + b) & _mask;
    h[2] = (h[2] + c) & _mask;
    h[3] = (h[3] + d) & _mask;
    h[4] = (h[4] + e) & _mask;
    h[5] = (h[5] + f) & _mask;
    h[6] = (h[6] + g) & _mask;
    h[7] = (h[7] + hh) & _mask;
  }
  final out = ByteData(sha256DigestBytes);
  for (var i = 0; i < 8; i++) {
    out.setUint32(i * 4, h[i]);
  }
  return out.buffer.asUint8List();
}

/// HMAC-SHA-256 of [message] under [key] (any length), 32 bytes.
Uint8List hmacSha256(List<int> key, List<int> message) {
  final hashedKey = key.length > _blockBytes ? sha256(key) : null;
  final shortKey = hashedKey ?? key;
  final inner = Uint8List(_blockBytes + message.length);
  final outer = Uint8List(_blockBytes + sha256DigestBytes);
  for (var i = 0; i < _blockBytes; i++) {
    final byte = i < shortKey.length ? shortKey[i] : 0;
    inner[i] = byte ^ 0x36;
    outer[i] = byte ^ 0x5c;
  }
  inner.setRange(_blockBytes, inner.length, message);
  final innerDigest = sha256(inner);
  outer.setRange(_blockBytes, outer.length, innerDigest);
  final tag = sha256(outer);
  // Best effort: the key material this function made is not left in memory.
  inner.fillRange(0, inner.length, 0);
  outer.fillRange(0, outer.length, 0);
  innerDigest.fillRange(0, innerDigest.length, 0);
  hashedKey?.fillRange(0, hashedKey.length, 0);
  return tag;
}

/// Whether [a] and [b] have the same length and bytes, in a time that depends
/// only on the length (use it to compare tags, never `==` on lists).
bool constantTimeEquals(List<int> a, List<int> b) {
  if (a.length != b.length) return false;
  var difference = 0;
  for (var i = 0; i < a.length; i++) {
    difference |= a[i] ^ b[i];
  }
  return difference == 0;
}
