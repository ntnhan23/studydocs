#!/bin/bash
# Toàn bộ test giả lập, chạy từ thư mục gốc (cần PLAYWRIGHT_CORE và Chrome)
fail=0; run() { echo "== $1"; shift; out=$(env "$@" bash test/multi.sh 2>&1); c=$?; echo "$out" | grep -c '^OK' ; [ $c = 0 ] && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }; }
# Có thể chạy cả unit test giao thức khi chỉ định đường dẫn Cargo.
if [ -n "${CARGO:-}" ]; then
  "$CARGO" test --offline --manifest-path core/Cargo.toml protocol || fail=1
fi
node test/i18n.mjs || fail=1
node test/poll-unit.mjs || fail=1
node test/nen.mjs || fail=1
node test/tep-unit.mjs || fail=1
node test/pdf-unit.mjs || fail=1
node test/go-khach.mjs || fail=1
node test/gui-len.mjs || fail=1
echo "== ảnh, tệp và khung giữ chỗ, hai máy"
out=$(node test/tep.mjs 4510 $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
echo "== phiên bản giao thức, trần phòng và card từ chối kết nối"
EXE=${EXE:-dist/studydocs.exe}; T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
pids=()
room_test() {
  local port=$1; shift
  "$EXE" --port "$port" --data "$T/$port" --no-open "$@" >/dev/null &
  pids+=($!)
}
room_test 4580 --host --debug-bus --max-people 3
for i in 4581 4582 4583; do room_test "$i" --bus ws://127.0.0.1:4580/busdebug; done
room_test 4584 --host --debug-bus --bus-refuse
room_test 4585 --bus ws://127.0.0.1:4584/busdebug
room_test 4586 --host --debug-bus --peers ws://127.0.0.1:4587/busdebug
room_test 4587 --bus ws://127.0.0.1:4586/busdebug --bus-delay 4000
sleep 2
node test/dang-noi.mjs || fail=1
node test/gioi-han.mjs || fail=1
echo "== Pomodoro ẩn cả khi chưa vào phòng lẫn trong phòng"
ROOT=$(pwd -W 2>/dev/null || pwd)
room_test 4588 --host --debug-bus
room_test 4589 --bus ws://127.0.0.1:4588/busdebug
sleep 2
node test/pomodoro.mjs http://127.0.0.1:4588 http://127.0.0.1:4589 "file:///${ROOT// /%20}/dist/StudyDocs.html?bus=ws://127.0.0.1:4588/busdebug" || fail=1
kill "${pids[@]}"; sleep 1
run "sóng tốt" P=4350
run "sóng chậm 30 ms mỗi mẩu" P=4360 DELAY=30
run "mất 1/20 mẩu" P=4370 DROP=20
run "phòng có mật khẩu, mất 1/20 mẩu" P=4375 DROP=20 PASS=abc12345
echo "== đo tốc độ, sóng 40 KB/giây"
EXE=${EXE:-dist/studydocs.exe}; T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T"); air="--no-open --bus-delay 0 --bus-rate 40000 --bus-rtt 30 --bus-mtu 527"
base=$(node --input-type=module -e "import { freeBase } from './test/cong.mjs'; console.log(await freeBase(4570, 3))") || exit 1
bus="ws://127.0.0.1:$base/busdebug"
"${HOST_EXE:-$EXE}" --port "$base" --data "$T/a" --host --debug-bus $air >/dev/null & p=$!
"$EXE" --port "$((base+1))" --data "$T/b" --bus "$bus" $air >/dev/null & q=$!
"$EXE" --port "$((base+2))" --data "$T/c" --bus "$bus" $air >/dev/null & r=$!
sleep 1.5
out=$(BUS_RTT=30 node test/toc-do.mjs "http://127.0.0.1:$base" "http://127.0.0.1:$((base+1))" "http://127.0.0.1:$((base+2))" 40000 $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
echo "== tệp PDF, hai máy, sóng 40 KB/giây"
out=$(node test/pdf-hai.mjs "http://127.0.0.1:$base/" "http://127.0.0.1:$((base+1))/" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
echo "== bình chọn, hai máy"
out=$(node test/poll.mjs "http://127.0.0.1:$base/" "http://127.0.0.1:$((base+1))/" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
echo "== đưa trang riêng và tệp vào phòng"
out=$(node test/dua-vao-phong.mjs "http://127.0.0.1:$base/" "http://127.0.0.1:$((base+1))/" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
echo "== bình luận, nhắc tên và ẩn trò chuyện, hai máy"
node test/binh-luan.mjs "http://127.0.0.1:$base/" "http://127.0.0.1:$((base+1))/" || fail=1
echo "== khoá trang chỉ xem, hai máy"
out=$(node test/khoa-trang.mjs "http://127.0.0.1:$base/" "http://127.0.0.1:$((base+1))/" 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p $q $r; sleep 1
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
out=$(node test/bang-ve.mjs http://127.0.0.1:4400/ http://127.0.0.1:4401/ $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
out=$(node test/to-mau.mjs http://127.0.0.1:4400/ http://127.0.0.1:4401/ 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p $q; sleep 1
echo "== tệp PDF, một máy"
T=$(mktemp -d); command -v cygpath >/dev/null && T=$(cygpath -m "$T")
"$EXE" --port 4405 --data "$T" --no-open >/dev/null & p=$!; sleep 1
out=$(node test/pdf.mjs http://127.0.0.1:4405 $SHOTS 2>&1) && echo QUA || { echo HỎNG; echo "$out" | tail -25; fail=1; }
kill $p; exit $fail
