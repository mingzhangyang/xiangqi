"""Exercise both wire protocols against the release binary, including stop."""
from pathlib import Path
from subprocess import Popen, PIPE
from queue import Queue
from threading import Thread
import re

exe = Path("rust/target/release/yijing")
for dialect in ("uci", "ucci"):
    with Popen([exe], stdin=PIPE, stdout=PIPE, text=True) as proc:
        lines = Queue()
        def reader():
            for line in proc.stdout:
                lines.put(line.strip())
        Thread(target=reader, daemon=True).start()
        def send(cmd):
            print(cmd, file=proc.stdin, flush=True)
        def until(prefix):
            while True:
                line = lines.get(timeout=5)
                if line.startswith(prefix):
                    return line
        send(dialect)
        until(dialect + "ok")
        if dialect == "uci":
            send("setoption name Threads value 2")
            send("setoption name Hash value 4")
            send("setoption name NNUE value true")
            send("position startpos")
            send("go depth 3 searchmoves b0c2")
            until("info depth 3 score cp ")
            assert until("bestmove") == "bestmove b0c2"
        else:
            send("setoption usemillisec true")
            send("position fen 3Rka3/6c2/4b3b/9/6p2/6P2/5r3/4B4/4A4/2BK5 b - - 0 1")
            send("banmoves e9e8")
            send("go depth 3")
            until("nobestmove")
        send("position startpos moves h2e2 h9g7")
        send("go nodes 100")
        assert " nodes 100 " in until("info depth")
        until("bestmove")
        send("go infinite")
        send("isready")
        until("readyok")
        send("stop")
        assert re.fullmatch(r"bestmove [a-i][0-9][a-i][0-9]", until("bestmove"))
        send("position startpos moves a0i9")
        until("info string invalid position")
        send("go movetime 35" if dialect == "uci" else "go time 1000 movestogo 25 increment 10")
        until("bestmove")
        send("quit")
        if dialect == "ucci":
            until("bye")
        assert proc.wait(timeout=5) == 0
        print(dialect, "passed")
