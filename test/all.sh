#!/bin/bash
# Toàn bộ test giả lập, chạy từ thư mục gốc (cần PLAYWRIGHT_CORE và Chrome)
fail=0; run() { echo "== $1"; shift; out=$(env "$@" bash test/multi.sh 2>&1); c=$?; echo "$out" | grep -c '^OK' ; [ $c = 0 ] && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }; }
node test/i18n.mjs || fail=1
run "sóng tốt" P=4350
run "sóng chậm 30 ms mỗi mẩu" P=4360 DELAY=30
run "mất 1/20 mẩu" P=4370 DROP=20
run "phòng có mật khẩu, mất 1/20 mẩu" P=4375 DROP=20 PASS=abc12345
echo "== file StudyDocs.html mở thẳng, mất 1/60 mẩu"
EXE=${EXE:-dist/studydocs.exe}; T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T"); ROOT=$(pwd -W 2>/dev/null || pwd)
"$EXE" --port 4390 --data "$T" --no-open --host --debug-bus --bus-drop 60 >/dev/null & p=$!; sleep 1
out=$(node test/ui.mjs http://127.0.0.1:4390 "file:///${ROOT// /%20}/dist/StudyDocs.html?bus=ws://127.0.0.1:4390/busdebug" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p; sleep 1
echo "== nhập mật khẩu phòng qua giao diện"
T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
"$EXE" --port 4395 --data "$T/a" --no-open --debug-bus >/dev/null & p=$!; "$EXE" --port 4396 --data "$T/b" --no-open --bus ws://127.0.0.1:4395/busdebug >/dev/null & q=$!; sleep 1
out=$(node test/khoa.mjs http://127.0.0.1:4395 http://127.0.0.1:4396 "file:///${ROOT// /%20}/dist/StudyDocs.html?bus=ws://127.0.0.1:4395/busdebug" $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p $q; sleep 1
echo "== Markdown"
T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
"$EXE" --port 4398 --data "$T" --no-open >/dev/null & p=$!; sleep 1
out=$(node test/markdown.mjs http://127.0.0.1:4398 $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -40; fail=1; }
kill $p; sleep 1
echo "== bảng vẽ, hai máy, mất 1/40 mẩu"
T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
"$EXE" --port 4400 --data "$T/a" --no-open --host --debug-bus --bus-drop 40 >/dev/null & p=$!; "$EXE" --port 4401 --data "$T/b" --no-open --bus ws://127.0.0.1:4400/busdebug >/dev/null & q=$!; sleep 1.5
curl -s -X POST -H 'Content-Type: application/json' -d '{"id":"bus"}' http://127.0.0.1:4401/api/join >/dev/null
out=$(node test/bang.mjs http://127.0.0.1:4400/ http://127.0.0.1:4401/ $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p $q; exit $fail
