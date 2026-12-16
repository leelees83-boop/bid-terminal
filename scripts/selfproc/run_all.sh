#!/bin/sh
# 자체 전자조달 병합 파이프라인을 순서대로 다시 돌린다.
#   sh artifacts/self-proc/run_all.sh
set -e
cd "$(dirname "$0")"
echo "1/6 build_merge"
python3 build_merge.py | head -3
echo "2/6 apply_open (customer-notices open 목록)"
python3 apply_open.py | head -2
echo "3/6 build_analysis4 (bid-index·analysis-summary·월 샤드)"
python3 ../g2b-openg/build_analysis4.py | head -6
cd ../../deploy-bid-terminal
echo "4/6 build_agency (agency.json)"
python3 scripts/build_agency.py | head -2
echo "5/6 build_open_notices (open-notices.json)"
python3 scripts/build_open_notices.py
echo "6/6 build_agency_class (agency-class.json)"
cd ..
python3 - <<'PY'
import importlib.util
spec = importlib.util.spec_from_file_location('b', 'tmp/agwork/build_agency_class.py')
b = importlib.util.module_from_spec(spec)
spec.loader.exec_module(b)
b.export()
PY
