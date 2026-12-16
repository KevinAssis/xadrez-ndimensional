// Gera uma tabela por combinação. Ver bots/gerar-finais.sh e docs/mates-minimos.md.
// K = rei atacante, Q = peça de apoio, D = rei isolado.
// Configure a análise com -DDIM=3 -DSIDE=6 e, para mudar a peça,
// -DAMAZON ou -DROOK. O padrão mantém a tabela de dama em 8⁴.
#ifndef DIM
#define DIM 4
#endif
#ifndef SIDE
#define SIDE 8
#endif
#include <algorithm>
#include <array>
#include <bitset>
#include <cstdint>
#include <iostream>
#include <map>
#include <string>
#include <vector>

namespace {
using namespace std;
static_assert(DIM >= 2 && DIM <= 4 && SIDE >= 3 && SIDE <= 8);
constexpr int N = SIDE * SIDE * (DIM >= 3 ? SIDE : 1) * (DIM == 4 ? SIDE : 1);
using Pos = array<int, DIM>;
Pos pos[N];
int indexOf(Pos a) {
  int key = 0;
  for (int i = DIM - 1; i >= 0; --i)
    key = SIDE * key + a[i];
  return key;
}

// Cada D tem uma transformação de reflexão e permutação aplicada
// igualmente às outras duas peças. Apenas 35 origens distintas para D.
uint16_t transformOf[N][N];
int row[N];
uint8_t distanceOf[N][N], line[N][N];
vector<int> neighbors[N], rays[N], origins;
struct Table {
  bitset<N> attack, defense;
  int count = 0;
};
vector<Table> table;

// Em um raio, cada passo tem componentes -1, 0 ou 1. A diferença dos
// índices dividida pelo comprimento identifica esse vetor sem colisões.
bool blocked(int q, int dest, int k) {
  int n = line[q][dest], s = distanceOf[q][k];
  return n > 1 && s < n && line[q][k] && line[q][k] == s && (k - q) * n == (dest - q) * s;
}
bool check(int q, int d, int k) { return line[q][d] && !blocked(q, d, k); }

void init() {
  for (int x = 0; x < N; x++) {
    int v = x;
    for (auto &coord : pos[x]) {
      coord = v % SIDE;
      v /= SIDE;
    }
  }
  for (int x = 0; x < N; x++) {
    Pos a = pos[x], b = a, order;
    for (int i = 0; i < DIM; i++)
      order[i] = i;
    for (auto &z : b)
      z = min(z, SIDE - 1 - z);
    sort(order.begin(), order.end(), [&](int i, int j) { return b[i] < b[j]; });
    sort(b.begin(), b.end());
    if (b == a)
      origins.push_back(x);
    for (int y = 0; y < N; y++) {
      Pos c = pos[y], t;
      int n = 0;
      bool valid = true;
      [[maybe_unused]] int axes = 0;
      for (int i = 0; i < DIM; i++) {
        int j = order[i];
        t[i] = a[j] >= (SIDE + 1) / 2 ? SIDE - 1 - c[j] : c[j];
        int r = abs(a[i] - c[i]);
        axes += r != 0;
        if (r && n && n != r)
          valid = false;
        n = max(n, r);
      }
      transformOf[x][y] = indexOf(t);
      distanceOf[x][y] = n;
      if (n == 1)
        neighbors[x].push_back(y);
#ifdef ROOK
      valid = axes == 1;
#elif defined(AMAZON)
      // Saltos da amazona não têm casas intermediárias.
      if (axes == 2 && !valid && n == 2) {
        line[x][y] = 1;
        rays[x].push_back(y);
      }
#endif
      if (valid && n) {
        line[x][y] = n;
        rays[x].push_back(y);
      }
    }
  }
  for (int x = 0; x < N; x++)
    row[x] = (find(origins.begin(), origins.end(), transformOf[x][x]) - origins.begin()) * N;
  table.resize(origins.size() * N);
}

struct State {
  int k, q, d;
};

// Depois do ataque, TODAS as fugas legais devem devolver uma vitória
// já conhecida. Na primeira camada só entra o próprio xeque-mate.
vector<State> findWins(bool full) {
  vector<State> wins;
  for (int d : origins)
    for (int k = 0; k < N; k++) {
      if (distanceOf[d][k] <= 1)
        continue;
      auto &t = table[row[d] + k];
      struct Exit {
        int square;
        const Table *after;
      };
      Exit exits[80];
      int num = 0;
      for (int e : neighbors[d])
        if (distanceOf[e][k] > 1) {
          exits[num] = {e, &table[row[e] + transformOf[e][k]]};
          if (num && exits[num].after->count < exits[0].after->count)
            swap(exits[0], exits[num]);
          num++;
        }
      auto tryQueen = [&](int q) {
        if (q == k || q == d || t.defense[q])
          return;
        bool move = false;
        for (int i = 0; i < num; i++) {
          auto [e, after] = exits[i];
          if (check(q, e, k))
            continue;
          // Ao capturar a dama desprotegida, D empata por material.
          if (q == e || !after->attack[transformOf[e][q]])
            return;
          move = true;
        }
        if (!move && !check(q, d, k))
          return;
        t.defense.set(q);
        wins.push_back({k, q, d});
      };
      // Se uma fuga nunca dá vitória, a dama tem de cobri-la.
      if (full || !num || exits[0].after->count)
        for (int q = 0; q < N; q++)
          tryQueen(q);
      else
        for (int q : rays[exits[0].square])
          tryQueen(q);
    }
  return wins;
}

// Para a vez do atacante, basta UM lance para uma posição vencedora.
// Inverta os raios livres de Q e os passos de K. D não pode estar
// em xeque antes desse ataque. Só atualize após terminar a camada.
int predecessors(const vector<State> &wins) {
  int added = 0;
  for (auto [k, q, d] : wins) {
    auto add = [&, d = d](int x, int y) {
      if (y == d || x == y || distanceOf[x][d] < 2 || check(y, d, x))
        return;
      auto &t = table[row[d] + x];
      if (!t.attack[y]) {
        t.attack.set(y);
        t.count++;
        added++;
      }
    };
    for (int x : neighbors[k])
      add(x, q);
    for (int y : rays[q])
      if (!blocked(q, y, k) && !blocked(q, y, d))
        add(k, y);
  }
  return added;
}

// Volte a contar as orientações reais de D. Para cada par de reis legais,
// só exclua as casas ocupadas e as damas que já dão xeque antes do ataque.
void report() {
  uint64_t total = 0, wins = 0;
  int multiplicity[N] = {};
  for (int x = 0; x < N; x++)
    multiplicity[transformOf[x][x]]++;
  for (int d : origins) {
    for (int k = 0; k < N; k++) {
      if (distanceOf[d][k] < 2)
        continue;
      int legal = N - 2;
      for (int q : rays[d])
        if (q != k && check(q, d, k))
          legal--;
      total += legal * multiplicity[d];
      wins += table[row[d] + k].count * multiplicity[d];
    }
  }
  cerr << "Vez do ataque, mate forçado em " << wins << " de " << total << " posições.\n";
}

// Um byte por eixo. Resolva também empates entre as margens de D.
uint32_t key(State state) {
  auto [k, q, d] = state;
  Pos axes;
  for (int i = 0; i < DIM; i++)
    axes[i] = 64 * pos[d][i] + 8 * pos[k][i] + pos[q][i];
  sort(axes.begin(), axes.end());
  uint32_t result = 0;
  for (int axis : axes)
    result = 256 * result + axis;
  return result;
}
} // namespace

int main(int argc, char **argv) {
  init();
  map<uint32_t, int> distances;
  const bool summary = argc > 1 && string(argv[1]) == "--resumo";
  int maxDepth = 0, maxAttack = 0;
  for (int ply = 1;; ply++) {
    auto wins = findWins(argc > 1 && string(argv[1]) == "--completo");
    int added = predecessors(wins);
    cerr << ply << "  " << wins.size() << "  " << added << "\n";
    if (!wins.empty())
      maxDepth = ply;
    if (added)
      maxAttack = ply;
    if (!summary) {
      for (auto state : wins) {
        auto [it, inserted] = distances.emplace(key(state), ply);
        if (it->second != ply)
          return 1;
      }
    }
    if (!added)
      break;
  }
  report();
  cerr << "Máximo de ataques com o atacante na vez: " << maxAttack << ".\n";
  if (summary)
    return 0;
  // A tabela ordenada cabe no JS sem perda de precisão. Grave as diferenças
  // em base 36 para reduzir o tamanho entregue aos workers.
#ifdef AMAZON
  const char *kind = "amazon";
#elif defined(ROOK)
  const char *kind = "rook";
#else
  const char *kind = "queen";
#endif
  cout << "  { kind: \"" << kind << "\", dimensions: " << DIM << ", side: " << SIDE
       << ", scale: " << maxDepth << ", deltas:\n    \"";
  uint64_t previous = 0;
  int i = 0;
  for (auto [code, ply] : distances) {
    uint64_t entry = uint64_t(code) * maxDepth + ply - 1;
    uint64_t diff = entry - previous;
    previous = entry;
    string digits;
    do {
      digits += "0123456789abcdefghijklmnopqrstuvwxyz"[diff % 36];
      diff /= 36;
    } while (diff);
    reverse(digits.begin(), digits.end());
    if (i)
      cout << (i % 40 ? "." : ".\" +\n    \"");
    cout << digits;
    ++i;
  }
  cout << "\" },\n";
}
