# Minimal reader for Wicked Engine archives (.wiscene), following WickedEngine/wiArchive.h + wiECS.h.
import struct, sys
class Ar:
    def __init__(self, path):
        d = open(path, 'rb').read()
        self.version, props = struct.unpack_from('<QQ', d, 0)
        thumb = props & 0xffffffff; comp = (props >> 32) & 1
        self.pos = 16 + thumb
        if comp:
            import zstandard
            body = zstandard.ZstdDecompressor().decompress(d[self.pos:], max_output_size=1 << 31)
            d = d[:self.pos] + body
        self.d = d
    def u8(self): v = self.d[self.pos]; self.pos += 1; return v
    def u16(self): v = struct.unpack_from('<H', self.d, self.pos)[0]; self.pos += 2; return v
    def u32raw(self): v = struct.unpack_from('<I', self.d, self.pos)[0]; self.pos += 4; return v
    def u64(self): v = struct.unpack_from('<Q', self.d, self.pos)[0]; self.pos += 8; return v
    def i64(self): v = struct.unpack_from('<q', self.d, self.pos)[0]; self.pos += 8; return v
    def boolean(self): return self.u32raw() == 1            # bool is stored as uint32
    uint = u64; sint = i64                                    # (unsigned) int are stored as 64-bit
    def f32(self): v = struct.unpack_from('<f', self.d, self.pos)[0]; self.pos += 4; return v
    def f64(self): v = struct.unpack_from('<d', self.d, self.pos)[0]; self.pos += 8; return v
    def fN(self, n): v = struct.unpack_from('<%df' % n, self.d, self.pos); self.pos += 4 * n; return list(v)
    def string(self):
        n = self.u64(); s = self.d[self.pos:self.pos + n].decode('utf-8', 'replace'); self.pos += n
        return s
    def bytesvec(self):
        n = self.u64(); b = self.d[self.pos:self.pos + n]; self.pos += n; return b
    def vec(self, fn): return [fn() for _ in range(self.u64())]
    def rawvec(self, fmt, size):   # vector of POD elements read with their native size
        n = self.u64(); import array
        a = struct.unpack_from('<%d%s' % (n * len(fmt), fmt[0]) if len(set(fmt)) == 1 else '<' + fmt * n, self.d, self.pos)
        self.pos += n * size; return a
    def entity(self): return self.u64()
