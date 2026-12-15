"""Treino experimental de valor após K+D jogar, em 8⁴ livre, com ROCm."""
import argparse
import ctypes as c
import json
from pathlib import Path
import subprocess
import tempfile
import time
import torch
from torch import nn

parser = argparse.ArgumentParser()
parser.add_argument("--segundos", type=int, default=60)
parser.add_argument("--saida", type=Path, default=Path(".agents/treino-4d"))
parser.add_argument("--retomar", action="store_true")
args = parser.parse_args()
if not torch.version.hip or not torch.cuda.is_available() or args.segundos < 1:
    parser.error("Use PyTorch ROCm com GPU AMD e duração positiva.")
root = Path(__file__).resolve().parent
out = args.saida
out.mkdir(exist_ok=True, parents=True)
checkpoint = out / "treino.pt"
if not args.retomar and checkpoint.exists():
    parser.error("Escolha outra pasta ou use --retomar.")
torch.manual_seed(11901)
gpu = torch.cuda.get_device_properties(0)
print(gpu.name, flush=True)
with tempfile.TemporaryDirectory() as tmp:
    so = str(Path(tmp) / "finais.so")
    subprocess.run(["hipcc", "-O3", "-shared", "-fPIC", "--offload-arch=" + gpu.gcnArchName.split(":")[0],
                    str(root / "finais.hip"), "-o", so], check=True)
    play = c.CDLL(so).games
play.argtypes = [c.c_void_p, c.c_void_p, c.c_int, c.c_uint64, c.c_int, c.c_void_p]
batch = 16384
turns = 16
rows = torch.arange(batch, device="cuda")


def simulate(start):
    trace = torch.zeros((batch, 2*turns+1, 12), device="cuda", dtype=torch.uint8)
    ends = torch.empty(batch, device="cuda", dtype=torch.int32)
    if play(trace.data_ptr(), ends.data_ptr(), batch, start, turns, torch.cuda.current_stream().cuda_stream):
        raise RuntimeError("Falha no simulador HIP")
    return trace, ends


def features(p):
    k, q, d = p.float().chunk(3, dim=1)
    # Invariância à reflexão e à permutação de eixos.
    arrays = [(k-d).abs(), (q-d).abs(), (k-q).abs(), torch.minimum(d, 7-d),
              torch.minimum(k, 7-k), torch.minimum(q, 7-q)]
    return torch.cat([a.sort(1).values for a in arrays], 1) / 7


def sample(start):
    trace, end = simulate(start)
    # Um ataque por partida, com quatro respostas adicionais disponíveis.
    t = 1 + rows % (turns - 4)
    valid = (end == 0) | (end.abs() > t)
    target = ((end > t) & (end <= t+4)).float()
    return features(trace[rows, 2*t-1]), target, valid


def audit():
    trace, ends = simulate(1)
    picks = list(range(32)) + (ends > 0).nonzero().flatten()[:32].tolist()
    logs = [{"end": int(ends[i]), "states": trace[i].tolist()} for i in picks]
    path = out / "auditoria.json"
    path.write_text(json.dumps(logs))
    subprocess.run(["node", "--import", "tsx", str(root / "conferir.ts"), str(path)], check=True)


audit()
net = nn.Sequential(nn.Linear(24, 64), nn.ReLU(), nn.Linear(64, 32), nn.ReLU(), nn.Linear(32, 1)).cuda()
optimizer = torch.optim.AdamW(net.parameters(), lr=0.003)
loss = nn.BCEWithLogitsLoss(reduction="none")
total, best = 0, float("inf")
if args.retomar:
    saved = torch.load(checkpoint, weights_only=True)
    net.load_state_dict(saved["net"])
    optimizer.load_state_dict(saved["optimizer"])
    total, best = saved["total"], saved["best"]


def holdout(first):
    x, y, mask = (torch.cat(col) for col in zip(*(sample(first+i*batch) for i in range(8))))
    return x[mask], y[mask]


def report(data):
    x, y = data
    z = net(x).flatten()
    rate = y.mean()
    return {"amostras": len(y), "mates": int(y.sum()), "perda": loss(z, y).mean().item(),
            "constante": loss(torch.logit(rate).expand_as(y), y).mean().item(),
            "taxa_top_10": y[z.topk(len(y)//10).indices].mean().item()}


def write_json(path, payload):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, allow_nan=False))
    tmp.replace(path)


validation = holdout(1 << 20)
test = holdout(1 << 21)
started = time.monotonic()
last, initial = started, total
while True:
    for _ in range(32):
        x, y, valid = sample((1 << 32) + total)
        error = loss(net(x).flatten(), y)
        objective = (error * valid).sum() / valid.sum()
        optimizer.zero_grad(set_to_none=True)
        objective.backward()
        optimizer.step()
        total += batch
    torch.cuda.synchronize()
    now = time.monotonic()
    elapsed = now - started
    done = elapsed >= args.segundos
    if now-last < 10 and not done:
        continue
    last = now
    with torch.no_grad():
        metrics = report(validation)
        print(json.dumps(dict(metrics, segundos=round(elapsed, 2), partidas=total,
                              partidas_s=round((total-initial)/elapsed))), flush=True)
        if metrics["perda"] < best:
            best = metrics["perda"]
            write_json(out / "valor.json", {"format": "kqk8-v1", "total": total,
                       "layers": [p.tolist() for p in net.parameters()]})
        temp = checkpoint.with_suffix(".tmp")
        torch.save(dict(net=net.state_dict(), optimizer=optimizer.state_dict(), total=total, best=best), temp)
        temp.replace(checkpoint)
        if done:
            model = json.loads((out / "valor.json").read_text())
            for p, values in zip(net.parameters(), model["layers"]):
                p.copy_(torch.tensor(values))
            result = report(test)
            result.update(partidas_modelo=model["total"], partidas_total=total, segundos=elapsed)
            write_json(out / "teste.json", result)
            print("Teste", result)
            break
