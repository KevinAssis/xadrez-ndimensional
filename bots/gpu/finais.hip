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
__global__ void play(byte *data, int *ends, int count, unsigned long long seed, int turns) {
    int id = blockIdx.x * blockDim.x + threadIdx.x;
    if (id >= count) return;
    unsigned long long index = seed + id;
    // Reserve as primeiras 2²⁴ sementes para auditoria, validação e teste.
    const unsigned long long range = (1ull << 32) - (1ull << 24);
    unsigned initial = index < (1ull << 32) ? unsigned(index) : (1u << 24) + (index - (1ull << 32)) % range;
    unsigned s = initial * 2654435761u;
    if (!s) s = 1;
    Pos k, q, d;
    do {
        k = sample(s); d = sample(s); q = sample(s);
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
                if (value > best) { best = value; bestK = a; bestQ = q; }
            }
            if (neighbor(d,i,a) && dist(k,a) == 1 && ray(q,a,k) && ray(q,a,d)) {
                bool mate = true;
                for (int j = 0; j < 4; j++) {
                    int x = d.v[j];
                    if (a.v[j] != x && x != 0 && x != 7) mate = false;
                }
                int value = (mate ? 100 : 18) - 5*sum(a,d) + int(draw(s)%18);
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
        for (int i = 0; i < 81; i++) {
            Pos a;
            if (!neighbor(d,i,a) || dist(k,a) <= 1 || ray(q,a,k)) continue;
            int center = 0;
            for (int j = 0; j < 4; j++) center += min(a.v[j], 7-a.v[j]);
            int value = !dist(q,a) ? 100 : center + int(draw(s)%36);
            if (value > best) { best = value; bestD = a; }
        }
        if (best < 0) { ends[id] = ray(q,d,k) ? t : -1000; return; }
        d = bestD;
        p += 12; record(p,k,q,d);
        if (!dist(d,q)) { ends[id] = -t; return; }
    }
}

extern "C" int games(byte *data, int *ends, int n, unsigned long long seed, int turns, hipStream_t stream) {
    play<<<(n+127)/128,128,0,stream>>>(data,ends,n,seed,turns);
    return hipGetLastError();
}
