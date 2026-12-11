#!/bin/bash
# 지역 허브 하나를 커밋·푸시하고 GitHub Pages 빌드·라이브 응답까지 확인한다.
# 사용: bash scripts/deploy_region.sh <slug> <지역명>
set -u
cd /workspace/deploy-bid-terminal || exit 1
SLUG="$1"; NAME="$2"
git add "company/region/$SLUG" company/company.css 2>/dev/null
if git diff --cached --quiet; then
  echo "no-changes $SLUG"
else
  git commit -q -m "지역 허브 배포: $NAME (company/region/$SLUG/)"
  git push -q origin main || { echo "push-failed $SLUG"; exit 1; }
fi
STATUS=""
for i in $(seq 1 24); do
  sleep 8
  STATUS=$(gh api repos/leelees83-boop/bid-terminal/pages/builds/latest --jq '.status' 2>/dev/null)
  [ "$STATUS" != "building" ] && break
done
CODE=$(curl -s -o /tmp/region_$SLUG.html -w "%{http_code}" -H "Cache-Control: no-cache" "https://leelees83-boop.github.io/bid-terminal/company/region/$SLUG/?v=$(date +%s)")
TITLE=$(grep -o "<title>[^<]*</title>" /tmp/region_$SLUG.html | head -1 | sed 's/<[^>]*>//g')
echo "RESULT slug=$SLUG name=$NAME build=$STATUS http=$CODE title=$TITLE"
