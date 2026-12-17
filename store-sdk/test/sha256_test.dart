import 'dart:convert';
import 'dart:typed_data';

import 'package:flood_store_sdk/src/sha256.dart';
import 'package:test/test.dart';

String hex(List<int> bytes) =>
    [for (final b in bytes) b.toRadixString(16).padLeft(2, '0')].join();

List<int> text(String value) => ascii.encode(value);

List<int> repeat(int byte, int count) => List.filled(count, byte);

void main() {
  group('SHA-256 (FIPS 180-4 and NIST examples)', () {
    final vectors = <String, (List<int>, String)>{
      'empty string': (
        text(''),
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ),
      '"abc"': (
        text('abc'),
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      ),
      '448-bit message': (
        text('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'),
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
      ),
      '896-bit message': (
        text(
          'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmn'
          'hijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu',
        ),
        'cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1',
      ),
      'one million "a"': (
        repeat(0x61, 1000000),
        'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
      ),
      // Padding boundaries (reference values of a second implementation).
      '55 bytes': (
        repeat(0x61, 55),
        '9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318',
      ),
      '56 bytes': (
        repeat(0x61, 56),
        'b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a',
      ),
      '63 bytes': (
        repeat(0x61, 63),
        '7d3e74a05d7db15bce4ad9ec0658ea98e3f06eeecf16b4c6fff2da457ddc2f34',
      ),
      '64 bytes': (
        repeat(0x61, 64),
        'ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb',
      ),
      '65 bytes': (
        repeat(0x61, 65),
        '635361c48bb9eab14198e76ea8ab7f1a41685d6ad62aa9146d301d4f17eb0ae0',
      ),
      '119 bytes': (
        repeat(0x61, 119),
        '31eba51c313a5c08226adf18d4a359cfdfd8d2e816b13f4af952f7ea6584dcfb',
      ),
      '120 bytes': (
        repeat(0x61, 120),
        '2f3d335432c70b580af0e8e1b3674a7c020d683aa5f73aaaedfdc55af904c21c',
      ),
    };
    vectors.forEach((name, vector) {
      test(name, () {
        final digest = sha256(vector.$1);
        expect(digest, hasLength(sha256DigestBytes));
        expect(hex(digest), vector.$2);
      });
    });

    test('does not change its input', () {
      final input = Uint8List.fromList(text('abc'));
      sha256(input);
      expect(input, text('abc'));
    });
  });

  group('HMAC-SHA-256 (RFC 4231)', () {
    test('case 1', () {
      expect(
        hex(hmacSha256(repeat(0x0b, 20), text('Hi There'))),
        'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
      );
    });
    test('case 2', () {
      expect(
        hex(hmacSha256(text('Jefe'), text('what do ya want for nothing?'))),
        '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
      );
    });
    test('case 3', () {
      expect(
        hex(hmacSha256(repeat(0xaa, 20), repeat(0xdd, 50))),
        '773ea91e36800e46854db8ebd09181a72959098b3ef8c122d9635514ced565fe',
      );
    });
    test('case 4', () {
      expect(
        hex(hmacSha256([for (var i = 1; i <= 25; i++) i], repeat(0xcd, 50))),
        '82558a389a443c0ea4cc819899f2083a85f0faa3e578f8077a2e3ff46729665b',
      );
    });
    test('case 5 (truncated to 128 bits)', () {
      final tag = hmacSha256(repeat(0x0c, 20), text('Test With Truncation'));
      expect(hex(tag.sublist(0, 16)), 'a3b6167473100ee06e0c796c2955552b');
    });
    test('case 6 (key longer than the block)', () {
      expect(
        hex(
          hmacSha256(
            repeat(0xaa, 131),
            text('Test Using Larger Than Block-Size Key - Hash Key First'),
          ),
        ),
        '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
      );
    });
    test('case 7 (key and data longer than the block)', () {
      expect(
        hex(
          hmacSha256(
            repeat(0xaa, 131),
            text(
              'This is a test using a larger than block-size key and a '
              'larger than block-size data. The key needs to be hashed '
              'before being used by the HMAC algorithm.',
            ),
          ),
        ),
        '9b09ffa71b942fcb27635fbcd5b0e944bfdc63644f0713938a7f51535c3a35e2',
      );
    });
  });

  group('constantTimeEquals', () {
    test('compares tags', () {
      final tag = hmacSha256(text('k'), text('m'));
      expect(constantTimeEquals(tag, Uint8List.fromList(tag)), isTrue);
      final other = Uint8List.fromList(tag)..[31] ^= 1;
      expect(constantTimeEquals(tag, other), isFalse);
      expect(constantTimeEquals(tag, tag.sublist(0, 16)), isFalse);
      expect(constantTimeEquals(const [], const []), isTrue);
    });
  });
}
