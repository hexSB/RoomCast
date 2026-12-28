# Wraps the PNG pictures of an .icns file in a Windows .ico.
import struct, sys
data = open(sys.argv[1], 'rb').read()
images, at = {}, 8
while at < len(data):
    size = struct.unpack('>I', data[at + 4:at + 8])[0]
    body = data[at + 8:at + size]
    if body[:4] == b'\x89PNG':
        images[struct.unpack('>I', body[16:20])[0]] = body
    at += size
images = sorted((n, body) for n, body in images.items() if n <= 256)
assert images, 'No usable pictures in the icon'
head, offset = struct.pack('<HHH', 0, 1, len(images)), 6 + 16 * len(images)
for n, body in images:
    head += struct.pack('<BBBBHHII', n % 256, n % 256, 0, 0, 1, 32, len(body), offset)
    offset += len(body)
open(sys.argv[2], 'wb').write(head + b''.join(body for _, body in images))
