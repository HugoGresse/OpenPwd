/** Largest side an image is decoded at: a full-resolution phone photo is slow and no clearer. */
const MAX_SIDE = 1600;

function luminances(image: ImageBitmap): {
	data: Uint8ClampedArray;
	width: number;
	height: number;
} {
	const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
	const width = Math.max(1, Math.round(image.width * scale));
	const height = Math.max(1, Math.round(image.height * scale));
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext('2d', { willReadFrequently: true });
	if (!context) throw new Error('No 2D canvas');
	// A transparent screenshot would read as black on black.
	context.fillStyle = '#fff';
	context.fillRect(0, 0, width, height);
	context.drawImage(image, 0, 0, width, height);

	const rgba = context.getImageData(0, 0, width, height).data;
	const data = new Uint8ClampedArray(width * height);
	for (let pixel = 0; pixel < data.length; pixel += 1) {
		const at = pixel * 4;
		data[pixel] =
			((rgba[at] ?? 0) * 299 + (rgba[at + 1] ?? 0) * 587 + (rgba[at + 2] ?? 0) * 114) / 1000;
	}
	return { data, width, height };
}

/**
 * The text of the QR code in an image (a screenshot, a photo), or undefined if none is found.
 * Runs in the browser only: the image and what it holds are never sent anywhere. The decoder
 * is loaded on first use, so pages that never scan do not download it.
 */
export async function readQrCode(file: Blob): Promise<string | undefined> {
	const zxing = await import('@zxing/library');
	const image = await createImageBitmap(file);
	try {
		const { data, width, height } = luminances(image);
		const source = new zxing.RGBLuminanceSource(data, width, height);
		const hints = new Map([[zxing.DecodeHintType.TRY_HARDER, true]]);
		const reader = new zxing.QRCodeReader();
		for (const candidate of [source, source.invert()]) {
			try {
				return reader
					.decode(new zxing.BinaryBitmap(new zxing.HybridBinarizer(candidate)), hints)
					.getText();
			} catch (cause) {
				if (!(
					cause instanceof zxing.NotFoundException ||
					cause instanceof zxing.ChecksumException ||
					cause instanceof zxing.FormatException
				))
					throw cause;
				reader.reset();
			}
		}
		return undefined;
	} finally {
		image.close();
	}
}
