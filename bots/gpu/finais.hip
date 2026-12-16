// Uma partida por thread. Exclusivo para K+D contra K, 8⁴ livre.
#include <hip/hip_runtime.h>
using byte = unsigned char;
struct Pos { int v[4]; };
__device__ unsigned draw(unsigned &s) {
    s ^= s << 13; s ^= s >> 17; s ^= s << 5;
    return s;
}
__device__ Pos sample(unsigned &s) {
    unsigned bits = draw(s);
    return {int(bits & 7), int(bits >> 3 & 7), int(bits >> 6 & 7), int(bits >> 9 & 7)};
}
__device__ int dist(Pos a, Pos b) {
    int d = 0;
    for (int j = 0; j < 4; j++) d = max(d, abs(a.v[j]-b.v[j]));
    return d;
}
__device__ int sum(Pos a, Pos b) {
    int d = 0;
    for (int j = 0; j < 4; j++) d += abs(a.v[j]-b.v[j]);
    return d;
}
__device__ bool neighbor(Pos p, int i, Pos &out) {
    if (i == 40) return false;
    for (int j = 0; j < 4; j++, i /= 3) {
        int x = p.v[j] + i % 3 - 1;
        if (x < 0 || x > 7) return false;
        out.v[j] = x;
    }
    return true;
}
__device__ bool ray(Pos q, Pos d, Pos k) {
    int len = dist(q, d);
    if (!len) return false;
    int step = dist(q, k);
    bool blocked = step && step < len;
    for (int j = 0; j < 4; j++) {
        int dx = d.v[j] - q.v[j];
        if (dx && abs(dx) != len) return false;
        blocked &= (k.v[j] - q.v[j]) * len == dx * step;
    }
    return !blocked;
}
__device__ void record(byte *p, Pos k, Pos q, Pos d) {
    for (int j = 0; j < 4; j++) {
        p[j] = k.v[j]; p[4+j] = q.v[j]; p[8+j] = d.v[j];
    }
}
// Para dar mate já no próximo ataque, a dama precisa alcançar uma casa
// interna adjacente nas dimensões de borda, sob proteção do próprio rei.
__device__ bool mateNext(Pos k, Pos q, Pos d) {
    if (dist(k,d) != 2) return false;
    int dirs = 0;
    for (int j = 0; j < 4; j++)
        if (d.v[j] == 0 || d.v[j] == 7) dirs |= 1 << j;
    for (int mask = dirs; mask; mask = (mask-1) & dirs) {
        Pos target = d;
        for (int j = 0; j < 4; j++)
            if (mask & (1 << j)) target.v[j] = d.v[j] == 0 ? 1 : 6;
        if (dist(k,target) == 1 && ray(q,target,k) && ray(q,target,d)) return true;
    }
    return false;
}

__device__ int edge(int x) { return min(x, 7-x); }

// Bonificação para a oposição nas faces e o apoio na segunda borda.
__device__ int support(Pos k, Pos d) {
    int result = 0;
    for (int j = 0; j < 4; j++) {
        if (edge(d.v[j]) || abs(k.v[j]-d.v[j]) != 2) continue;
        int lateral = sum(k,d)-2;
        result = max(result, 22-6*lateral);
    }
    return result;
}

__global__ void play(byte *data, int *ends, byte *stats, int count, unsigned long long seed, int turns) {
    int id = blockIdx.x * blockDim.x + threadIdx.x;
    if (id >= count) return;
    unsigned long long index = seed + id;
    // Reserve as primeiras 2²⁴ sementes para auditoria, validação e teste.
    const unsigned long long range = (1ull << 32) - (1ull << 24);
    unsigned initial = index < (1ull << 32) ? unsigned(index) : (1u << 24) + (index - (1ull << 32)) % range;
    unsigned s = initial * 2654435761u;
    if (!s) s = 1;
    // Perfis intercalados em cada lote. A versão anterior usa stats nulo.
    // Sublote de teste reservado. A partida parte de duas bordas próximas
    // e a avaliação ocorre após o primeiro ataque, antes de o rei se afastar.
    bool challenge = stats && seed >= (1ull << 22) && seed < (1ull << 24);
    int profile = stats ? id % 4 : 0;
    int selected = challenge ? 1 : 1 + (id / 4) % (turns - 6);
    Pos k, q, d;
    do {
        k = sample(s); d = sample(s); q = sample(s);
        // Inclua posições difíceis próximas à interseção de duas faces.
        if (stats && (challenge || (draw(s) & 1))) {
            d.v[0] = draw(s) % 2;
            d.v[1] = draw(s) % (challenge ? 2 : 3);
            for (int j = 0; j < 4; j++) k.v[j] = max(0, min(7, d.v[j] + int(draw(s)%5) - 2));
        }
    } while (dist(k,d) <= 1 || !dist(k,q) || !dist(q,d) || ray(q,d,k));
    s ^= unsigned(index >> 32) * 2246822519u;
    if (!s) s = 1;
    byte *p = data + id * (2*turns+1)*12;
    record(p,k,q,d);
    ends[id] = 0; // Sem mate dentro do horizonte, não presume empate.
    for (int t = 1; t <= turns; t++) {
        Pos bestK = k, bestQ = q;
        int best = -10000;
        // Aproximação do rei ou xeque de contato protegido.
        for (int i = 0; i < 81; i++) {
            Pos a;
            if (neighbor(k,i,a) && dist(a,d) > 1 && dist(a,q)) {
                int value = 5 * (sum(k,d)-sum(a,d)) - 8 * dist(a,d) + int(draw(s)%13);
                if (stats) value += support(a,d);
                if (value > best) { best = value; bestK = a; bestQ = q; }
            }
            if (neighbor(d,i,a) && dist(k,a) == 1 && ray(q,a,k) && ray(q,a,d)) {
                bool mate = true;
                for (int j = 0; j < 4; j++) {
                    int x = d.v[j];
                    if (a.v[j] != x && x != 0 && x != 7) mate = false;
                }
                int value = (mate ? 100 : 18) - 5*sum(a,d) + int(draw(s)%18);
                if (stats) {
                    if (sum(a,d) == 1) value += 12;
                    if (sum(a,d) == 2 && support(k,d) == 22) value += 22;
                }
                if (value > best) { best = value; bestK = k; bestQ = a; }
            }
        }
        // Sondar também reposicionamentos da dama em raios livres.
        for (int i = 0; i < 32; i++) {
            Pos a;
            if (!neighbor(q,draw(s)%81,a) || !dist(a,k) || dist(a,d) <= 1) continue;
            int value = 6 - 5*dist(a,d) + int(draw(s)%18);
            if (value > best) { best = value; bestK = k; bestQ = a; }
        }
        k = bestK; q = bestQ;
        p += 12; record(p,k,q,d);
        Pos bestD = d;
        best = -1;
        int exits = 0, safe = 0, deep = 0, central = 0, two = 0, ties = 0, margin = 0;
        for (int i = 0; i < 81; i++) {
            Pos a;
            if (!neighbor(d,i,a) || dist(k,a) <= 1 || ray(q,a,k)) continue;
            int center = 0;
            for (int j = 0; j < 4; j++) center += min(a.v[j], 7-a.v[j]);
            int value = !dist(q,a) ? 100 : center + int(draw(s)%36);
            if (stats) {
                int first = 4, second = 4;
                for (int j = 0; j < 4; j++) {
                    int e = edge(a.v[j]);
                    second = min(second, max(first,e));
                    first = min(first,e);
                }
                bool loss = mateNext(k,q,a);
                exits++;
                if (!loss) {
                    safe++;
                    deep += first >= 2;
                    two = max(two, first + second);
                    margin = max(margin, first);
                    if (center > central) { central = center; ties = 0; }
                    if (center == central) ties++;
                }
                if (profile) {
                    value = 64*center + int(draw(s)%32);
                    if (profile >= 2) value += (loss ? 0 : 4096) + 6*dist(k,a);
                    if (profile == 3) value += 256*(first+second) + 128*first;
                    if (!dist(q,a)) value = 10000;
                }
            }
            if (value > best) { best = value; bestD = a; }
        }
        if (stats && t == selected) {
            byte *out = stats + id*8;
            out[0] = exits; out[1] = safe; out[2] = deep; out[3] = central;
            out[4] = two; out[5] = ties; out[6] = margin; out[7] = ray(q,d,k);
        }
        if (best < 0) { ends[id] = ray(q,d,k) ? t : -1000; return; }
        d = bestD;
        p += 12; record(p,k,q,d);
        if (!dist(d,q)) { ends[id] = -t; return; }
    }
}

extern "C" int games(byte *data, int *ends, byte *stats, int n, unsigned long long seed, int turns, hipStream_t stream) {
    play<<<(n+127)/128,128,0,stream>>>(data,ends,stats,n,seed,turns);
    return hipGetLastError();
}
