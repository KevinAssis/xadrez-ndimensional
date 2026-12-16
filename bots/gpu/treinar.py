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
parser.add_argument("--versao", choices=["v1", "v2"], default="v2")
mode = parser.add_mutually_exclusive_group()
mode.add_argument("--avaliar", action="store_true", help="Só auditar e avaliar o modelo de saída.")
mode.add_argument("--retomar", action="store_true")
args = parser.parse_args()
v2 = args.versao == "v2"
version = "kqk8-" + args.versao
if not torch.version.hip or not torch.cuda.is_available() or args.segundos < 1:
    parser.error("Use PyTorch ROCm com GPU AMD e duração positiva.")
root = Path(__file__).resolve().parent
out = args.saida
out.mkdir(exist_ok=True, parents=True)
checkpoint = out / "treino.pt"
if args.avaliar and json.loads((out / "valor.json").read_text())["format"] != version:
    parser.error("Formato do modelo incompatível com --versao.")
if not args.retomar and not args.avaliar and (checkpoint.exists() or (out / "valor.json").exists()):
    parser.error("Escolha outra pasta ou use --retomar.")
torch.manual_seed(11901)
gpu = torch.cuda.get_device_properties(0)
print(gpu.name, flush=True)
with tempfile.TemporaryDirectory() as tmp:
    so = str(Path(tmp) / "finais.so")
    subprocess.run(["hipcc", "-O3", "-shared", "-fPIC", "--offload-arch=" + gpu.gcnArchName.split(":")[0],
                    str(root / "finais.hip"), "-o", so], check=True)
    play = c.CDLL(so).games
play.argtypes = [c.c_void_p, c.c_void_p, c.c_void_p, c.c_int, c.c_uint64, c.c_int, c.c_void_p]
batch = 16384
turns = 16
rows = torch.arange(batch, device="cuda")


def simulate(start):
    trace = torch.zeros((batch, 2*turns+1, 12), device="cuda", dtype=torch.uint8)
    ends = torch.empty(batch, device="cuda", dtype=torch.int32)
    stats = torch.zeros((batch, 8), device="cuda", dtype=torch.uint8) if v2 else None
    if play(trace.data_ptr(), ends.data_ptr(), stats.data_ptr() if v2 else None, batch, start, turns, torch.cuda.current_stream().cuda_stream):
        raise RuntimeError("Falha no simulador HIP")
    return trace, ends, stats


def features(p, stats):
    k, q, d = p.float().chunk(3, dim=1)
    # Invariância à reflexão e à permutação de eixos.
    arrays = [(k-d).abs(), (q-d).abs(), (k-q).abs(), torch.minimum(d, 7-d),
              torch.minimum(k, 7-k), torch.minimum(q, 7-q)]
    if not v2:
        return torch.cat([a.sort(1).values for a in arrays], 1) / 7
    # Preserve as relações dentro de cada eixo ao ordenar os quatro eixos.
    key = sum(a * (8 ** (5-i)) for i, a in enumerate(arrays))
    order = key.argsort(1)
    axes = torch.cat([a.gather(1, order) for a in arrays], 1)
    return torch.cat([axes / 7, stats / scale], 1)


scale = torch.tensor([80, 80, 80, 12, 6, 80, 3, 1], device="cuda")
profiles = rows % 4
selected = 1 + (rows // 4) % (turns - 6) if v2 else 1 + rows % (turns - 4)


def sample(start):
    trace, end, stats = simulate(start)
    t = selected
    valid = (end == 0) | (end.abs() > t)
    target = ((end > t) & (end <= t+(6 if v2 else 4))).float()
    if v2:
        # Descarte mates em dois já demonstráveis pelo verificador de regras.
        valid &= stats[:, 1] > 0
    return features(trace[rows, 2*t-1], stats), target, valid


def audit():
    trace, ends, stats = simulate(1)
    picks = list(range(32)) + (ends > 0).nonzero().flatten()[:32].tolist()
    if v2:
        for profile in range(4):
            wins = (ends > 0) & (profiles == profile)
            picks.extend(wins.nonzero().flatten()[:8].tolist())
    logs = [{"end": int(ends[i]), "states": trace[i].tolist(),
             "t": int(selected[i]), "profile": i % 4, "stats": stats[i].tolist() if v2 else None}
            for i in dict.fromkeys(picks)]
    path = out / "auditoria.json"
    path.write_text(json.dumps(logs))
    subprocess.run(["node", "--import", "tsx", str(root / "conferir.ts"), str(path)], check=True)


net = nn.Sequential(nn.Linear(32 if v2 else 24, 64), nn.ReLU(), nn.Linear(64, 32), nn.ReLU(), nn.Linear(32, 4 if v2 else 1)).cuda()
optimizer = torch.optim.AdamW(net.parameters(), lr=0.003)
loss = nn.BCEWithLogitsLoss(reduction="none")
total, best = 0, float("inf")
if args.retomar:
    saved = torch.load(checkpoint, weights_only=True)
    if saved.get("format", "kqk8-v1") != version:
        parser.error("A versão do treino salvo difere de --versao.")
    net.load_state_dict(saved["net"])
    optimizer.load_state_dict(saved["optimizer"])
    total, best = saved["total"], saved["best"]


def holdout(first):
    batches = 64 if v2 else 8
    x, y, mask = (torch.cat(col) for col in zip(*(sample(first+i*batch) for i in range(batches))))
    return x[mask], y[mask], profiles.repeat(batches)[mask]


def metrics(z, y):
    rate = y.mean().clamp(1e-8, 1-1e-7)
    return {"amostras": len(y), "mates": int(y.sum()), "perda": loss(z, y).mean().item(),
            "constante": loss(torch.logit(rate).expand_as(y), y).mean().item(),
            "taxa_top_10": y[z.topk(len(y)//10).indices].mean().item()}


def report(data):
    x, y, profile = data
    z = net(x)
    if not v2:
        return metrics(z.flatten(), y)
    z = z.gather(1, profile[:, None]).flatten()
    groups = [metrics(z[profile == i], y[profile == i]) for i in range(4)]
    return {"perfis": groups, "perda": sum(r["perda"] for r in groups) / 4,
            "relativa": sum(r["perda"] / r["constante"] for r in groups) / 4}


def write_json(path, payload):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, allow_nan=False))
    tmp.replace(path)


def evaluate():
    model = json.loads((out / "valor.json").read_text())
    for p, values in zip(net.parameters(), model["layers"], strict=True):
        p.copy_(torch.tensor(values))
    result = report(holdout(1 << 21))
    if v2:
        # Um segundo conjunto de teste com partidas mais perto da conversão.
        outputs, labels = [], []
        for i in range(256):
            trace, end, stats = simulate((1 << 22) + i * batch)
            outputs.append(net(features(trace[:, 1], stats))[rows, profiles])
            labels.append(torch.where(((end == 0) | (end.abs() > 1)) & (stats[:, 1] > 0),
                                      ((end > 1) & (end <= 7)).float(), -1.))
        z = torch.cat(outputs).view(-1, 4)
        y = torch.cat(labels).view(-1, 4)
        result["desafios"] = [metrics(z[:, i][y[:, i] >= 0], y[:, i][y[:, i] >= 0]) for i in range(4)]
        path = out / "auditoria.json"
        logs = json.loads(path.read_text())
        active = [r for r in logs if not r["end"] or abs(r["end"]) > r["t"]]
        x = features(torch.tensor([r["states"][2*r["t"]-1] for r in active], device="cuda"),
                     torch.tensor([r["stats"] for r in active], device="cuda"))
        for r, f, pred in zip(active, x.tolist(), net(x).sigmoid().tolist()):
            r.update(features=f, predictions=pred)
        write_json(path, logs)
        subprocess.run(["node", "--import", "tsx", str(root / "conferir.ts"), str(path), str(out / "valor.json")],
                       check=True)
    result["partidas_modelo"] = model["total"]
    return result


audit()
if args.avaliar:
    with torch.no_grad():
        result = evaluate()
        write_json(out / "avaliacao.json", result)
        print(result)
    raise SystemExit

validation = holdout(1 << 20)
started = time.monotonic()
last, initial = started, total
while True:
    for _ in range(32):
        x, y, valid = sample((1 << 32) + total)
        z = net(x)
        error = loss(z[rows, profiles] if v2 else z.flatten(), y)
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
        scores = report(validation)
        print(json.dumps(dict(scores, segundos=round(elapsed, 2), partidas=total,
                              partidas_s=round((total-initial)/elapsed))), flush=True)
        quality = scores["relativa" if v2 else "perda"]
        if quality < best:
            best = quality
            write_json(out / "valor.json", {"format": version, "total": total,
                       "layers": [p.tolist() for p in net.parameters()]})
        temp = checkpoint.with_suffix(".tmp")
        torch.save(dict(format=version, net=net.state_dict(), optimizer=optimizer.state_dict(), total=total, best=best), temp)
        temp.replace(checkpoint)
        if done:
            result = evaluate()
            result.update(partidas_total=total, segundos=elapsed)
            write_json(out / "teste.json", result)
            print("Teste", result)
            break
