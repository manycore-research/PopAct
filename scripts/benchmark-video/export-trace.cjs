// Observe the isolated benchmark's actual FFmpeg input. The production exporter stays snapshot-local.
const { channel } = require('node:diagnostics_channel');
const { openSync, readSync, closeSync } = require('node:fs');
const assert = require('node:assert/strict');

function exportTrace(ipcMain, win) {
  let run, finalJob;
  function confirm(event) {
    if (event.sender !== win.webContents) throw Error('Unexpected confirmation sender');
    run = { confirmedAt: performance.now(), inputFrames: 0 };
    finalJob = undefined;
    event.returnValue = true;
  }
  function openFinal(event, jobId) {
    if (event.sender !== win.webContents || finalJob?.id !== jobId || finalJob.state !== 'completed') {
      throw Error('Completion does not match the confirmed export');
    }
    const fd = openSync(finalJob.path, 'r');
    try {
      const header = Buffer.alloc(12);
      assert.equal(readSync(fd, header), header.length);
      assert.equal(header.toString('ascii', 4, 8), 'ftyp', 'Video quality check: readable MP4 header');
      run.fileOpenedAt = performance.now();
    } finally {
      closeSync(fd);
    }
    return true;
  }
  const processes = channel('child_process');
  function observe({ process: child }) {
    child.once('spawn', () => {
      if (!run || !child.spawnargs.includes('image2pipe') || !child.spawnargs.includes('pipe:0')) return;
      const trace = run;
      child.once('close', code => {
        if (code === 0) trace.encoderExitedAt = performance.now();
      });
      const write = child.stdin.write;
      child.stdin.write = function(chunk, ...args) {
        const at = performance.now();
        const accepted = write.call(this, chunk, ...args);
        trace.firstInputAt ??= at;
        trace.lastInputAt = at;
        trace.inputFrames++;
        return accepted;
      };
    });
  }
  processes.subscribe(observe);
  ipcMain.on('benchmark:confirm-export', confirm);
  ipcMain.handle('benchmark:open-export', openFinal);
  return {
    firstReady() { run.firstReadyAt ??= performance.now(); },
    finished(job) { finalJob = job; },
    result(expectedFrames) {
      assert.equal(run.inputFrames, expectedFrames, 'Expected one encoder input write per decoded frame');
      assert.ok(run.confirmedAt <= run.firstReadyAt && run.firstReadyAt <= run.firstInputAt &&
        run.firstInputAt < run.lastInputAt && run.lastInputAt <= run.encoderExitedAt &&
        run.encoderExitedAt <= run.fileOpenedAt, 'Invalid export event order');
      return { ...run, jobId: finalJob.id };
    },
    close() {
      processes.unsubscribe(observe);
      ipcMain.removeListener('benchmark:confirm-export', confirm);
      ipcMain.removeHandler('benchmark:open-export');
    }
  };
}
module.exports = { exportTrace };
