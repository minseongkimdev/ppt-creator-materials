const puppeteer = require('puppeteer');
const { PDFDocument, rgb } = require('pdf-lib');
const path = require('path');
const fs = require('fs');

async function htmlToPdf(htmlFile) {
  const absPath = path.resolve(htmlFile);
  const outputFile = htmlFile.replace(/\.html$/, '.pdf');

  console.log(`📄 변환 시작: ${htmlFile}`);

  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();

  // 슬라이드 기본 크기(1280×720)에 맞는 뷰포트, 고해상도 캡처
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 });

  await page.goto(`file://${absPath}`, { waitUntil: 'networkidle0' });

  // 모든 애니메이션 제거 + 숨겨진 요소 강제 표시
  await page.evaluate(() => {
    // 1. 모든 CSS 애니메이션/트랜지션 완전 비활성화
    const noAnim = document.createElement('style');
    noAnim.textContent = `
      *, *::before, *::after {
        animation: none !important;
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        animation-fill-mode: none !important;
        transition: none !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
      }
    `;
    document.head.appendChild(noAnim);

    // 2. data-step 요소 전체 표시 (페이드업 효과 무시)
    document.querySelectorAll('[data-step]').forEach(el => {
      el.classList.add('visible');
      el.style.setProperty('opacity', '1', 'important');
      el.style.setProperty('transform', 'none', 'important');
    });

    // 3. auto-reveal 자식 요소 전체 표시
    document.querySelectorAll('.auto-reveal > *').forEach(el => {
      el.style.setProperty('opacity', '1', 'important');
      el.style.setProperty('transform', 'none', 'important');
    });

    // 4. 타이핑 애니메이션 요소 전체 너비로 표시
    document.querySelectorAll('.typing-text').forEach(el => {
      el.style.setProperty('width', '100%', 'important');
    });

    // 5. 막대 그래프(bar-fill) — animation 없으면 CSS width:0 이 남으므로 CSS 변수로 직접 지정
    document.querySelectorAll('.bar-fill').forEach(el => {
      const w = getComputedStyle(el).getPropertyValue('--bar-w').trim();
      if (w) el.style.setProperty('width', w, 'important');
    });

    // 6. compare-fill 막대 그래프
    document.querySelectorAll('.compare-fill').forEach(el => {
      const w = getComputedStyle(el).getPropertyValue('--fill-w').trim();
      if (w) el.style.setProperty('width', w, 'important');
    });

    // 7. 원형 프로그레스바 — SVG stroke-dashoffset 최종값으로 설정
    document.querySelectorAll('.circle-progress[data-percent]').forEach(cp => {
      const pct = +(cp.dataset.percent || 0);
      const fillEl = cp.querySelector('.circle-fill');
      const numEl = cp.querySelector('.circle-num');
      if (fillEl) {
        const r = +fillEl.getAttribute('r');
        const circ = 2 * Math.PI * r;
        fillEl.setAttribute('stroke-dasharray', String(circ));
        fillEl.setAttribute('stroke-dashoffset', String(circ * (1 - pct / 100)));
      }
      if (numEl) numEl.textContent = pct + '%';
    });

    // 8. data-count-to 카운트업 요소 최종값으로 설정
    document.querySelectorAll('[data-count-to]').forEach(el => {
      const target = el.dataset.countTo;
      const suffix = el.dataset.countSuffix || '';
      el.textContent = Number(target).toLocaleString() + suffix;
    });
  });

  const slideCount = await page.$$eval('.slide', els => els.length);
  console.log(`🗂  총 ${slideCount}개 슬라이드 발견`);

  const pdfDoc = await PDFDocument.create();

  // A4 가로 (포인트 단위: A4 = 297×210mm)
  const A4_W = 841.89;
  const A4_H = 595.28;

  const deckHandle = await page.$('#deck');

  for (let i = 0; i < slideCount; i++) {
    // i번째 슬라이드만 표시
    await page.evaluate((idx) => {
      document.querySelectorAll('.slide').forEach((s, j) => {
        if (j === idx) {
          s.classList.add('active');
          s.style.setProperty('opacity', '1', 'important');
          s.style.zIndex = '10';
        } else {
          s.classList.remove('active');
          s.style.setProperty('opacity', '0', 'important');
          s.style.zIndex = '1';
        }
      });
    }, i);

    // 렌더링 안정화 대기
    await new Promise(r => setTimeout(r, 80));

    // #deck 영역 스크린샷 (1280×720 @ 2x = 2560×1440px)
    const imgBuffer = await deckHandle.screenshot({ type: 'png' });

    const img = await pdfDoc.embedPng(imgBuffer);
    const { width: imgW, height: imgH } = img.scale(1);

    const pdfPage = pdfDoc.addPage([A4_W, A4_H]);

    // 검정 배경
    pdfPage.drawRectangle({
      x: 0, y: 0,
      width: A4_W, height: A4_H,
      color: rgb(0, 0, 0),
    });

    // 비율 유지하면서 A4 안에 꽉 채우기 (letterbox)
    const scale = Math.min(A4_W / imgW, A4_H / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const x = (A4_W - drawW) / 2;
    const y = (A4_H - drawH) / 2;

    pdfPage.drawImage(img, { x, y, width: drawW, height: drawH });

    process.stdout.write(`  [${i + 1}/${slideCount}] 완료\r`);
  }

  console.log(`\n💾 저장 중...`);
  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(outputFile, pdfBytes);

  await browser.close();
  console.log(`✅ 완료: ${outputFile}`);
}

const args = process.argv.slice(2);

if (args[0] === '-f') {
  const dir = args[1];
  if (!dir) {
    console.error('사용법: node to-pdf.js -f <폴더명>');
    process.exit(1);
  }
  const absDir = path.resolve(dir);
  if (!fs.existsSync(absDir)) {
    console.error(`❌ 폴더 없음: ${absDir}`);
    process.exit(1);
  }
  const files = fs.readdirSync(absDir)
    .filter(f => f.endsWith('.html'))
    .map(f => path.join(absDir, f));
  if (files.length === 0) {
    console.error(`❌ HTML 파일 없음: ${absDir}`);
    process.exit(1);
  }
  console.log(`📂 ${files.length}개 파일 일괄 변환 시작\n`);
  (async () => {
    for (const file of files) {
      await htmlToPdf(file).catch(err => {
        console.error(`❌ 오류 [${file}]:`, err.message);
      });
    }
    console.log('\n🎉 일괄 변환 완료');
  })();
} else {
  const input = args[0];
  if (!input) {
    console.error('사용법: node to-pdf.js <파일명.html>');
    console.error('       node to-pdf.js -f <폴더명>');
    process.exit(1);
  }
  htmlToPdf(input).catch(err => {
    console.error('❌ 오류:', err.message);
    process.exit(1);
  });
}
