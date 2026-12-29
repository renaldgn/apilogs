'use strict';

class QueueFullError extends Error {
  constructor() {
    super('log queue is full');
    this.code = 'QUEUE_FULL';
  }
}

class BatcherClosedError extends Error {
  constructor() {
    super('log batcher is shutting down');
    this.code = 'BATCHER_CLOSED';
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class LogBatcher {
  constructor(writer, options = {}) {
    this.writer = writer;
    this.queueSize = options.queueSize || 5000;
    this.batchSize = options.batchSize || 200;
    this.flushIntervalMs = options.flushIntervalMs || 500;
    this.flushTimeoutMs = options.flushTimeoutMs || 5000;
    this.maxRetries = options.maxRetries ?? 3;
    this.logger = options.logger || console;

    this.queue = [];
    this.closed = false;
    this.flushing = false;
    this.flushPromise = null;

    this.stats = {
      enqueued: 0,
      inserted: 0,
      dropped: 0,
      flush_errors: 0,
    };

    this.timer = setInterval(() => {
      this._triggerFlush();
    }, this.flushIntervalMs);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  enqueueMany(entries) {
    if (this.closed) {
      throw new BatcherClosedError();
    }

    const available = this.queueSize - this.queue.length;
    if (available <= 0) {
      this.stats.dropped += entries.length;
      const err = new QueueFullError();
      err.accepted = 0;
      throw err;
    }

    const toAccept = entries.length <= available ? entries : entries.slice(0, available);
    for (let i = 0; i < toAccept.length; i++) {
      this.queue.push(toAccept[i]);
    }
    this.stats.enqueued += toAccept.length;

    if (this.queue.length >= this.batchSize) {
      this._triggerFlush();
    }

    if (toAccept.length < entries.length) {
      this.stats.dropped += entries.length - toAccept.length;
      const err = new QueueFullError();
      err.accepted = toAccept.length;
      throw err;
    }

    return toAccept.length;
  }

  getStats() {
    return {
      queue_len: this.queue.length,
      queue_cap: this.queueSize,
      ...this.stats,
    };
  }

  _triggerFlush() {
    if (this.flushing || this.queue.length === 0) return;
    this.flushing = true;
    this.flushPromise = this._drainLoop().finally(() => {
      this.flushing = false;
      this.flushPromise = null;
    });
  }

  async _drainLoop() {
    while (this.queue.length > 0) {
      const batch = this.queue.splice(0, this.batchSize);
      await this._flushWithRetry(batch);
    }
  }

  async _flushWithRetry(batch) {
    let lastErr;
    const attempts = this.maxRetries + 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const inserted = await this.writer.insertBatch(batch, this.flushTimeoutMs);
        this.stats.inserted += inserted;
        return;
      } catch (err) {
        lastErr = err;
        this.logger.warn(
          `[batcher] insert gagal (attempt ${attempt}/${attempts}, batch=${batch.length}): ${err.message}`
        );
        if (attempt < attempts) {
          await sleep(attempt * 200);
        }
      }
    }

    this.stats.flush_errors += 1;
    this.stats.dropped += batch.length;
    this.logger.error(
      `[batcher] insert gagal permanen, ${batch.length} log dibuang: ${lastErr ? lastErr.message : 'unknown'}`
    );
  }

  async stop() {
    this.closed = true;
    clearInterval(this.timer);
    if (this.flushPromise) {
      await this.flushPromise;
    }
    if (this.queue.length > 0) {
      await this._drainLoop();
    }
  }
}

module.exports = { LogBatcher, QueueFullError, BatcherClosedError };
