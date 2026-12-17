const {test,expect}=require('@playwright/test');
const {PDFDocument,StandardFonts,rgb}=require('pdf-lib');
const fs=require('node:fs/promises');
async function fixture(){const doc=await PDFDocument.create();const font=await doc.embedFont(StandardFonts.Helvetica);for(let i=0;i<3;i++){const p=doc.addPage([595,842]);p.drawText('SECRET OFFICE '+(i+1),{x:60,y:60,size:16,font});}return Buffer.from(await doc.save());}
async function open(page,id){await page.goto('/?tool='+id);await expect(page.locator('#modal')).toHaveClass(/active/);}
async function upload(page,id){await page.locator(id).setInputFiles({name:'office.pdf',mimeType:'application/pdf',buffer:await fixture()});}
async function result(page,button){await expect(page.locator(button)).toBeEnabled();await page.locator(button).click();await expect(page.locator('.result-panel')).toHaveClass(/active/);const pending=page.waitForEvent('download');await page.locator('#resultDownloadBtn').click();const download=await pending;return fs.readFile(await download.path());}
test('dashboard, every registered tool and no runtime errors',async({page})=>{const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto('/');await expect(page.locator('#homeContent .tool-card')).toHaveCount(18);const cards=page.locator('#homeContent .tool-card');for(let i=0;i<18;i++){await cards.nth(i).click();await expect(page.locator('#modalBody [data-role=process]')).toHaveCount(1);await page.locator('#modalClose').click();}expect(errors).toEqual([]);});
test('merge downloads six pages and malicious filename stays text',async({page})=>{await open(page,'merge');const buffer=await fixture();await page.locator('#mIn').setInputFiles([{name:'<img src=x onerror=alert(1)>.pdf',mimeType:'application/pdf',buffer},{name:'second.pdf',mimeType:'application/pdf',buffer}]);await expect(page.locator('#mList img')).toHaveCount(0);const doc=await PDFDocument.load(await result(page,'#mBtn'));expect(doc.getPageCount()).toBe(6);});
test('split range and compression preserve physical dimensions',async({page})=>{await open(page,'split');await upload(page,'#sIn');await expect(page.locator('#sBtn')).toBeEnabled();await page.locator('#sFrom').fill('2');await page.locator('#sTo').fill('3');expect((await PDFDocument.load(await result(page,'#sBtn'))).getPageCount()).toBe(2);await page.locator('#modalClose').click();await open(page,'compress');await upload(page,'#cIn');const doc=await PDFDocument.load(await result(page,'#cBtn'));expect(doc.getPageCount()).toBe(3);expect(doc.getPage(0).getSize()).toEqual({width:595,height:842});});
test('redaction removes extractable original text',async({page})=>{await open(page,'redact');await upload(page,'#rdIn');await expect(page.locator('.redact-row')).toHaveCount(1);const bytes=await result(page,'#rdBtn');const doc=await PDFDocument.load(bytes);expect(doc.getPageCount()).toBe(3);const extracted=await page.evaluate(async bytes=>{const pdf=await window.pdfjsLib.getDocument({data:new Uint8Array(bytes),isEvalSupported:false}).promise;let text='';for(let i=1;i<=pdf.numPages;i++)text+=(await(await pdf.getPage(i)).getTextContent()).items.map(x=>x.str).join('');await pdf.destroy();return text;},[...bytes]);expect(extracted).toBe('');});
test('invalid file and enormous page range are rejected',async({page})=>{await open(page,'extract');await page.locator('#eIn').setInputFiles({name:'wrong.pdf',mimeType:'application/pdf',buffer:Buffer.from('not a pdf')});await expect(page.locator('#eBtn')).toBeDisabled();await upload(page,'#eIn');await expect(page.locator('#eBtn')).toBeEnabled();await page.locator('#ePages').fill('1-9999999999999');await page.locator('#eBtn').click();await expect(page.locator('#toastContainer')).toContainText('Choose pages between');});
test('office name persists as text and storage failures do not break tools',async({page,context})=>{await page.goto('/');await page.locator('#officeName').fill('<img src=x onerror=alert(1)>');await page.locator('#officeForm button').click();await page.reload();await expect(page.locator('#officeHeading')).toContainText('<img');await expect(page.locator('#officeHeading img')).toHaveCount(0);await context.addInitScript(()=>{Storage.prototype.getItem=()=>{throw new Error('blocked')};Storage.prototype.setItem=()=>{throw new Error('blocked')};});await page.reload();await expect(page.locator('#homeContent .tool-card')).toHaveCount(18);});
test('HTML and CV inputs cannot create executable elements',async({page})=>{await page.goto('/');await page.locator('[data-view=cv]').click();await page.locator('#cvEmail').fill('<img src=x onerror=alert(1)>');await expect(page.locator('#rpContact img')).toHaveCount(0);await open(page,'html2pdf');await page.locator('#hC').fill('<p>Safe text</p><img src="https://example.com/leak"><script>alert(1)</script>');let leaked=false;page.on('request',r=>{if(r.url().includes('example.com/leak'))leaked=true;});const download=page.waitForEvent('download');await page.locator('#hBtn').click();await download;expect(leaked).toBe(false);});
test('mobile layout and dialog focus',async({page})=>{await page.setViewportSize({width:390,height:844});await page.goto('/');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.locator('#homeContent .tool-card').first().click();await expect(page.locator('#modalClose')).toBeFocused();await page.keyboard.press('Escape');await expect(page.locator('#modal')).not.toHaveClass(/active/);});
test('OCR returns recognized English text from a synthetic PDF',async({page})=>{test.setTimeout(180000);await open(page,'ocr');await upload(page,'#ocrIn');await expect(page.locator('#ocrBtn')).toBeEnabled();await page.locator('#ocrBtn').click();await expect(page.locator('.result-panel')).toHaveClass(/active/,{timeout:150000});const pending=page.waitForEvent('download');await page.locator('#resultDownloadBtn').click();const bytes=await fs.readFile(await(await pending).path());expect(bytes.toString()).toContain('SECRET OFFICE');});
test('cached core tools work offline and missing assets are not HTML',async({page,context})=>{await page.goto('/');await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();await expect(page.locator('#homeContent .tool-card')).toHaveCount(18);const missing=await page.request.get('/vendor/missing.js');expect(missing.status()).toBe(404);await context.setOffline(true);await page.reload();await expect(page.locator('#homeContent .tool-card')).toHaveCount(18);await context.setOffline(false);});
test('organizing a long PDF preserves pages beyond thumbnail limit',async({page})=>{await open(page,'organize');const doc=await PDFDocument.create();for(let i=0;i<51;i++)doc.addPage([200+i,300]);await page.locator('#oIn').setInputFiles({name:'long.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())});await expect(page.getByRole('button',{name:'Move page later 1',exact:true})).toBeVisible();await page.getByRole('button',{name:'Move page later 1',exact:true}).click();const output=await PDFDocument.load(await result(page,'#oBtn'));expect(output.getPageCount()).toBe(51);expect(output.getPage(0).getWidth()).toBe(201);expect(output.getPage(50).getWidth()).toBe(250);});
async function inkBox(page, bytes) {
  return page.evaluate(async (data) => {
    const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
    const pg = await pdf.getPage(1);
    const vp = pg.getViewport({ scale: 0.5 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width); canvas.height = Math.ceil(vp.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    await pg.render({ canvasContext: ctx, viewport: vp, background: 'white' }).promise;
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0, n = 0;
    for (let y = 0; y < canvas.height; y++) for (let x = 0; x < canvas.width; x++) {
      const i = (y * canvas.width + x) * 4;
      if (pixels[i] < 90 && pixels[i + 1] < 90 && pixels[i + 2] < 90) {
        n++; if (x < minX) minX = x; if (y < minY) minY = y; if (x > maxX) maxX = x; if (y > maxY) maxY = y;
      }
    }
    await pdf.destroy();
    return { n, minX, minY, maxX, maxY, w: canvas.width, h: canvas.height };
  }, [...bytes]);
}
test('live crop keeps the selected area and drops the rest', async ({ page }) => {
  await open(page, 'pagefit');
  const doc = await PDFDocument.create();
  const page1 = doc.addPage([400, 400]);
  page1.drawRectangle({ x: 0, y: 0, width: 36, height: 36, color: rgb(0, 0, 0) });
  page1.drawRectangle({ x: 182, y: 182, width: 36, height: 36, color: rgb(0, 0, 0) });
  await page.locator('#pfIn').setInputFiles({ name: 'marks.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(page.locator('#pfCanvas')).toHaveAttribute('data-ready', '1');
  await page.locator('#pfCanvas').scrollIntoViewIfNeeded();
  const box = await page.locator('#pfCanvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.32, box.y + box.height * 0.32);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * 0.68, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator('#pfSheet')).toContainText('cropped');
  const output = await PDFDocument.load(await result(page, '#pfBtn'));
  expect(output.getPageCount()).toBe(1);
  expect(output.getPage(0).getWidth()).toBeCloseTo(400, 0);
  expect(output.getPage(0).getHeight()).toBeCloseTo(400, 0);
  const ink = await inkBox(page, await output.save());
  expect(ink.n).toBeGreaterThan(20);
  expect(ink.minX / ink.w).toBeGreaterThan(0.2);
  expect(ink.minY / ink.h).toBeGreaterThan(0.2);
  expect(ink.maxX / ink.w).toBeLessThan(0.8);
  expect(ink.maxY / ink.h).toBeLessThan(0.8);
});
test('A4, manual nudge and auto center place every page', async ({ page }) => {
  await open(page, 'pagefit');
  const doc = await PDFDocument.create();
  const square = doc.addPage([300, 300]);
  square.drawRectangle({ x: 130, y: 130, width: 40, height: 40, color: rgb(0, 0, 0) });
  doc.addPage([520, 300]);
  await page.locator('#pfIn').setInputFiles({ name: 'sheets.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) });
  await expect(page.locator('#pfCanvas')).toHaveAttribute('data-ready', '1');
  await page.getByRole('button', { name: 'Make all pages A4' }).click();
  await expect(page.locator('#pfCanvas')).toHaveAttribute('data-sheet', '595x842');
  const low = await PDFDocument.load(await result(page, '#pfBtn'));
  expect(low.getPageCount()).toBe(2);
  expect(low.getPage(0).getWidth()).toBeCloseTo(595.28, 1);
  expect(low.getPage(0).getHeight()).toBeCloseTo(841.89, 1);
  expect(low.getPage(1).getWidth()).toBeCloseTo(841.89, 1);
  expect(low.getPage(1).getHeight()).toBeCloseTo(595.28, 1);
  const lowInk = await inkBox(page, await low.save());
  const lowCenter = (lowInk.minY + lowInk.maxY) / 2 / lowInk.h;
  expect(lowCenter).toBeGreaterThan(0.7);
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const editor = page.locator('#pfCanvas');
  await editor.focus();
  for (let i = 0; i < 25; i++) await editor.press('Shift+ArrowUp');
  const nudged = await PDFDocument.load(await result(page, '#pfBtn'));
  const nudgedInk = await inkBox(page, await nudged.save());
  const nudgedCenter = (nudgedInk.minY + nudgedInk.maxY) / 2 / nudgedInk.h;
  expect(nudgedCenter).toBeLessThan(lowCenter - 0.15);
  await page.locator('#pfScope').selectOption('all');
  await page.getByRole('button', { name: 'Auto fit & center' }).click();
  const fitted = await PDFDocument.load(await result(page, '#pfBtn'));
  expect(fitted.getPage(0).getWidth()).toBeCloseTo(595.28, 1);
  expect(fitted.getPage(1).getWidth()).toBeCloseTo(841.89, 1);
  const centered = await inkBox(page, await fitted.save());
  expect(Math.abs(((centered.minX + centered.maxX) / 2 / centered.w) - 0.5)).toBeLessThan(0.08);
  expect(Math.abs(((centered.minY + centered.maxY) / 2 / centered.h) - 0.5)).toBeLessThan(0.08);
});
