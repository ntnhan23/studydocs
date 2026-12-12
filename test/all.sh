#!/bin/bash
# Toàn bộ test giả lập, chạy từ thư mục gốc (cần PLAYWRIGHT_CORE và Chrome)
fail=0; run() { echo "== $1"; shift; out=$(env "$@" bash test/multi.sh 2>&1); c=$?; echo "$out" | grep -c '^OK' ; [ $c = 0 ] && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }; }
node test/i18n.mjs || fail=1
run "sóng tốt" P=4350
run "sóng chậm 30 ms mỗi mẩu" P=4360 DELAY=30
run "mất 1/20 mẩu" P=4370 DROP=20
echo "== file StudyDocs.html mở thẳng, mất 1/60 mẩu"
EXE=${EXE:-dist/studydocs.exe}; T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T"); ROOT=$(pwd -W 2>/dev/null || pwd)
"$EXE" --port 4390 --data "$T" --no-open --host --debug-bus --bus-drop 60 >/dev/null & p=$!; sleep 1
out=$(node test/ui.mjs http://127.0.0.1:4390 "file:///${ROOT// /%20}/dist/StudyDocs.html?bus=ws://127.0.0.1:4390/busdebug" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p; exit $fail
