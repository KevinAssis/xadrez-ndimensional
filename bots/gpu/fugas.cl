// Compartilhado com a referência nativa de CPU. Os 12 bytes representam
// rei atacante, dama e rei defensor, cada um em quatro coordenadas de 0 a 7.
static inline int escape(const unsigned char *p, int index) {
    if (index == 40 || index >= 81) return 0;
    int target[4], gap = 0, step = 0, aligned = 1, safe = 0;
    for (int i = 0; i < 4; i++, index /= 3) {
        int x = p[8+i] + index % 3 - 1;
        if (x < 0 || x >= 8) return 0;
        target[i] = x;
        if (abs(x - p[i]) > 1) safe = 1;
        int diff = abs(x - p[4+i]);
        if (diff) {
            if (gap && gap != diff) aligned = 0;
            gap = diff;
            step = abs(p[i] - p[4+i]);
        }
    }
    if (!safe) return 0;
    if (!aligned || !gap) return 1; // Inclui captura da dama desprotegida.
    if (!step || step >= gap) return 0;
    // Só o próprio rei atacante pode bloquear a linha da dama.
    for (int i = 0; i < 4; i++) {
        if ((p[i] - p[4+i]) * gap != (target[i] - p[4+i]) * step) return 0;
    }
    return 1;
}

#ifdef __OPENCL_C_VERSION__
__kernel void count_moves(__global const uchar *positions, __global uchar *out) {
    int id = get_group_id(0), lane = get_local_id(0);
    uchar p[12];
    for (int i = 0; i < 12; i++) p[i] = positions[12*id + i];
    __local int counts[64];
    counts[lane] = escape(p, lane) + escape(p, lane + 64);
    for (int stride = 32; stride; stride /= 2) {
        barrier(CLK_LOCAL_MEM_FENCE);
        if (lane < stride) counts[lane] += counts[lane + stride];
    }
    if (!lane) out[id] = counts[0];
}
#endif
