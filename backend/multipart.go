package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"sort"
	"sync"

	"github.com/minio/minio-go/v7"
)

// uploadPartWorkers bounds how many parts upload concurrently and, with them,
// the number of partSize buffers kept in memory.
var uploadPartWorkers = 4

// partMemoryCap limits the aggregate buffer size so extreme part sizes
// (multi-hundred-MB parts for multi-TB objects) fall back to fewer workers.
const partMemoryCap = 256 * 1024 * 1024

type uploadPartReader struct {
	*bytes.Reader
	upload *s3Upload
}

func (reader uploadPartReader) Read(data []byte) (int, error) {
	count, err := reader.Reader.Read(data)
	reader.upload.markWrite()
	return count, err
}

func (upload *s3Upload) putObject(ctx context.Context, client *minio.Client, remote objectPath, reader io.Reader, size int64, options minio.PutObjectOptions) (minio.UploadInfo, error) {
	if size >= 0 && size <= 16*1024*1024 {
		return client.PutObject(ctx, remote.bucket, remote.key, reader, size, options)
	}
	maximumParts, partSize, _, err := minio.OptimalPartInfo(size, options.PartSize)
	if err != nil {
		return minio.UploadInfo{}, err
	}
	core := minio.Core{Client: client}
	uploadID, err := core.NewMultipartUpload(ctx, remote.bucket, remote.key, options)
	if err != nil {
		return minio.UploadInfo{}, err
	}
	completed := false
	defer func() {
		if !completed {
			cleanup, cancel := operationContext()
			defer cancel()
			_ = core.AbortMultipartUpload(cleanup, remote.bucket, remote.key, uploadID)
		}
	}()
	// Parts upload concurrently once a buffer fills, so the stream keeps
	// flowing while earlier parts are still in flight. Buffer handoff through
	// buffers both caps memory at workers * partSize and prevents the read
	// loop from running ahead of the workers.
	context, cancel := context.WithCancel(ctx)
	defer cancel()
	workers := uploadPartWorkers
	for workers > 1 && int64(workers)*partSize > partMemoryCap {
		workers--
	}
	buffers := make(chan []byte, workers)
	for i := 0; i < workers; i++ {
		buffers <- make([]byte, partSize)
	}
	var stateMutex sync.Mutex
	results := make(map[int]minio.CompletePart)
	var firstErr error
	fail := func(cause error) {
		stateMutex.Lock()
		if firstErr == nil {
			firstErr = cause
		}
		stateMutex.Unlock()
		cancel()
		// Unblocks a read stuck waiting for data that will never arrive
		// because every worker already failed.
		if closer, ok := reader.(io.Closer); ok {
			_ = closer.Close()
		}
	}
	var loopErr error
	var total int64
	blockIndex := 0
	var pending sync.WaitGroup
	for {
		buffer := <-buffers
		stateMutex.Lock()
		cause := firstErr
		stateMutex.Unlock()
		if cause != nil {
			break
		}
		count, readErr := io.ReadFull(reader, buffer)
		if readErr != nil && readErr != io.EOF && readErr != io.ErrUnexpectedEOF {
			loopErr = readErr
			break
		}
		if count == 0 {
			break
		}
		if blockIndex >= maximumParts {
			loopErr = errors.New("S3 upload exceeds the multipart limit")
			break
		}
		checksum := sha256.Sum256(buffer[:count])
		number := blockIndex + 1
		blockIndex++
		total += int64(count)
		pending.Add(1)
		go func(number int, data []byte, sum []byte) {
			defer pending.Done()
			body := uploadPartReader{Reader: bytes.NewReader(data), upload: upload}
			part, err := core.PutObjectPart(context, remote.bucket, remote.key, uploadID, number, body, int64(len(data)), minio.PutObjectPartOptions{Sha256Hex: hex.EncodeToString(sum)})
			if err != nil {
				fail(err)
			} else {
				stateMutex.Lock()
				results[number] = minio.CompletePart{PartNumber: part.PartNumber, ETag: part.ETag}
				stateMutex.Unlock()
			}
			// Returning the buffer unblocks the next read even after a
			// failure; the loop exits on firstErr before reusing it.
			buffers <- buffer
		}(number, buffer[:count], checksum[:])
		if readErr != nil {
			break
		}
	}
	pending.Wait()
	stateMutex.Lock()
	cause := firstErr
	stateMutex.Unlock()
	if cause != nil {
		return minio.UploadInfo{}, cause
	}
	if loopErr != nil {
		return minio.UploadInfo{}, loopErr
	}
	if size >= 0 && total != size {
		return minio.UploadInfo{}, io.ErrUnexpectedEOF
	}
	if blockIndex == 0 {
		return client.PutObject(context, remote.bucket, remote.key, bytes.NewReader(nil), 0, options)
	}
	numbers := make([]int, 0, len(results))
	for number := range results {
		numbers = append(numbers, number)
	}
	sort.Ints(numbers)
	parts := make([]minio.CompletePart, 0, len(numbers))
	for _, number := range numbers {
		parts = append(parts, results[number])
	}
	result, err := core.CompleteMultipartUpload(context, remote.bucket, remote.key, uploadID, parts, options)
	completed = err == nil
	return result, err
}
