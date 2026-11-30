# 서울·경기권 배추·무 가격 추이 대시보드 (로컬 실행)

```powershell
npm start
```

브라우저에서 http://localhost:8787 을 열고, 화면의 **API 인증키** 칸에 공공데이터포털 인증키를 입력한 뒤 조회합니다.
키를 매번 입력하기 싫으면 `.env.example`을 `.env`로 복사하고 `DATA_GO_KR_KEY=`에 키를 넣으세요. (`.env`는 `.gitignore`에 포함)

- `server.js`: 정적 파일 서빙 + `/api/price` 프록시 (키는 서버에서만 사용, 로그에 남기지 않음)
- `public/`: 화면 (HTML/CSS/JS, Chart.js·ExcelJS는 CDN)
- 조회 고정 조건: 배추 211, 무 231, 등급 04(상품), 구분 01(소매)·02(중도매). 품종·단위는 응답값 그대로 표시합니다.
