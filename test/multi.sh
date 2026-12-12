#!/bin/bash
# 3 "máy" trên 1 máy qua bus giả lập (KHÔNG phải Bluetooth thật): 1 chủ phòng, 2 khách. Chạy từ thư mục gốc.
# PASS = mật khẩu phòng (không dấu, trống = không khoá)
# DELAY = ms mỗi mẩu, DROP = cứ N mẩu mất 1 (0 = không mất)
EXE=${EXE:-dist/studydocs.exe}; T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
DELAY=${DELAY:-5}; DROP=${DROP:-0}; P=${P:-4310}; pids=()
trap 'kill "${pids[@]}" 2>/dev/null; rm -rf "$T"' EXIT
"$EXE" --port $P --data "$T/h" --no-open --host --debug-bus --bus-delay $DELAY --bus-drop $DROP > "$T/h.log" 2>&1 & pids+=($!)
sleep 1
[ -n "$PASS" ] && curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PASS\"}" http://127.0.0.1:$P/api/host
for i in 1 2; do "$EXE" --port $((P+i)) --data "$T/c$i" --no-open --bus ws://127.0.0.1:$P/busdebug --bus-delay $DELAY > "$T/c$i.log" 2>&1 & pids+=($!); done
sleep 1
for i in 1 2; do curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"bus"}' http://127.0.0.1:$((P+i))/api/join; echo; done
[ -n "$PASS" ] && for i in 1 2; do sleep 1; curl -s -X POST -H 'Content-Type: application/json' -d "{\"password\":\"$PASS\"}" http://127.0.0.1:$((P+i))/api/unlock; echo; done
node test/ui.mjs http://127.0.0.1:$((P+1)) http://127.0.0.1:$((P+2)) "$1"; code=$?
for i in 0 1 2; do echo "máy $i: $(curl -s http://127.0.0.1:$((P+i))/api/docs)"; done
cat "$T"/*.log | sort | uniq -c
exit $code
