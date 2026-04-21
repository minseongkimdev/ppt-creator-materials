const puppeteer = require('puppeteer');
const pptxgen = require('pptxgenjs');
const path = require('path');
const fs = require('fs');
const os = require('os');

async function htmlToPptx(htmlFile) {
  const absPath = path.resolve(htmlFile);
  const outputFile = htmlFile.replace(/\.html$/, '.pptx');

  console.log(`📄 변환 시작: ${htmlFile}`);

  const browser = await puppeteer.launch({ headless: 'new' });
  const page = await browser.newPage();

  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: 2 });
  await page.goto(`file://${absPath}`, { waitUntil: 'networkidle0' });

  const slideCount = await page.$$eval('.slide', els => els.length);
  console.log(`🗂  총 ${slideCount}개 슬라이드 발견`);

  // 모든 애니메이션 제거 + 모든 요소 최종 상태로 표시
  await page.evaluate(() => {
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

    // data-step 요소 전체 표시
    document.querySelectorAll('[data-step]').forEach(el => {
      el.classList.add('visible');
      el.style.setProperty('opacity', '1', 'important');
      el.style.setProperty('transform', 'none', 'important');
    });

    // auto-reveal 자식 요소 전체 표시
    document.querySelectorAll('.auto-reveal > *').forEach(el => {
      el.style.setProperty('opacity', '1', 'important');
      el.style.setProperty('transform', 'none', 'important');
    });

    // 타이핑 텍스트 전체 너비
    document.querySelectorAll('.typing-text').forEach(el => {
      el.style.setProperty('width', '100%', 'important');
    });

    // 막대 그래프
    document.querySelectorAll('.bar-fill').forEach(el => {
      const w = getComputedStyle(el).getPropertyValue('--bar-w').trim();
      if (w) el.style.setProperty('width', w, 'important');
    });
    document.querySelectorAll('.compare-fill').forEach(el => {
      const w = getComputedStyle(el).getPropertyValue('--fill-w').trim();
      if (w) el.style.setProperty('width', w, 'important');
    });

    // 원형 프로그레스바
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

    // 카운트업 최종값
    document.querySelectorAll('[data-count-to]').forEach(el => {
      el.textContent = Number(el.dataset.countTo).toLocaleString() + (el.dataset.countSuffix || '');
    });
  });

  const pptx = new pptxgen();
  pptx.defineLayout({ name: 'WIDESCREEN', width: 13.33, height: 7.5 });
  pptx.layout = 'WIDESCREEN';

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'to-pptx-'));
  const tmpFiles = [];

  const deckHandle = await page.$('#deck');

  for (let i = 0; i < slideCount; i++) {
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

    await new Promise(r => setTimeout(r, 80));

    const tmpPng = path.join(tmpDir, `slide-${String(i).padStart(4, '0')}.png`);
    await deckHandle.screenshot({ type: 'png', path: tmpPng });
    tmpFiles.push(tmpPng);

    const pptxSlide = pptx.addSlide();
    pptxSlide.addImage({ path: tmpPng, x: 0, y: 0, w: '100%', h: '100%' });

    process.stdout.write(`  [${i + 1}/${slideCount}] 완료\r`);
  }

  console.log(`\n💾 저장 중...`);
  await pptx.writeFile({ fileName: outputFile });

  tmpFiles.forEach(f => fs.unlinkSync(f));
  fs.rmdirSync(tmpDir);

  await browser.close();
  console.log(`✅ 완료: ${outputFile}`);
}

const args = process.argv.slice(2);

if (args[0] === '-f') {
  const dir = args[1];
  if (!dir) {
    console.error('사용법: node to-pptx.js -f <폴더명>');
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
      await htmlToPptx(file).catch(err => {
        console.error(`❌ 오류 [${file}]:`, err.message);
      });
    }
    console.log('\n🎉 일괄 변환 완료');
  })();
} else {
  const input = args[0];
  if (!input) {
    console.error('사용법: node to-pptx.js <파일명.html>');
    console.error('       node to-pptx.js -f <폴더명>');
    process.exit(1);
  }
  htmlToPptx(input).catch(err => {
    console.error('❌ 오류:', err.message);
    process.exit(1);
  });
}
