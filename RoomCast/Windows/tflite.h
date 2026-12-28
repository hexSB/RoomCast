// Reads TFLite models, for the Windows and Mac versions of tracker-net.h.
#pragma once
#include <cstdint>
#include <cstring>
#include <vector>

using std::vector;
template<class T> static T load(const uint8_t *at) { T v;memcpy(&v,at,sizeof v);return v; }

// A flatbuffer table. The numbers of its fields come from TFLite's schema.
struct Table {
    const uint8_t *at;
    const uint8_t *field(int id) const {
        const uint8_t *index=at-load<int32_t>(at);
        int offset=4+id*2<load<uint16_t>(index)?load<uint16_t>(index+4+id*2):0;
        return offset?at+offset:nullptr;
    }
    const uint8_t *follow(int id) const { const uint8_t *f=field(id);return f?f+load<uint32_t>(f):nullptr; }
    int byte(int id) const { const uint8_t *f=field(id);return f?*f:0; }
    int number(int id) const { const uint8_t *f=field(id);return f?load<int32_t>(f):0; }
    vector<int> numbers(int id) const {
        const uint8_t *f=follow(id);
        vector<int> all(f?load<uint32_t>(f):0);
        if (f) memcpy(all.data(),f+4,all.size()*4);
        return all;
    }
    vector<Table> tables(int id) const {
        const uint8_t *f=follow(id);
        vector<Table> all(f?load<uint32_t>(f):0);
        for (auto &t:all) f+=4,t.at=f+load<uint32_t>(f);
        return all;
    }
};

static float half(uint16_t h) {
    uint32_t bits=(h&0x7fffu)<<13,sign=(h&0x8000u)<<16;
    float v=load<float>(reinterpret_cast<uint8_t *>(&bits))*0x1p112f;
    memcpy(&bits,&v,4);
    bits|=sign;
    return load<float>(reinterpret_cast<uint8_t *>(&bits));
}
