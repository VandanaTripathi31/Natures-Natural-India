"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { isLegacyMediaUrl, shouldSkipOptimizer } from "../../lib/image-url";

export const DEFAULT_FALLBACK_IMAGE = "/images/fragrances_oil_1_18.webp";

export default function SafeImage({
  src,
  alt,

  fallbackIconSize: _fallbackIconSize,
  fallbackClassName: _fallbackClassName,
  ...imageProps
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  const usingFallback = !src || failed;
  const resolvedSrc = usingFallback ? DEFAULT_FALLBACK_IMAGE : src;
  const legacySrc = !usingFallback && isLegacyMediaUrl(resolvedSrc);
  // Legacy-host AND Cloudinary images are fetched directly by the browser
  // (see the note below); everything else still uses the optimizer.
  const skipOptimizer = !usingFallback && shouldSkipOptimizer(resolvedSrc);

  return (
    <Image
      src={resolvedSrc}
      alt={alt}
      // Three cases bypass the Vercel image optimizer (/_next/image):
      //
      // 1. Legacy Magento media URLs (see isLegacyMediaUrl): the optimizer
      //    fetches them server-side and blocks for its full upstream
      //    timeout when the old server is slow/dead, so onError — and the
      //    fallback — only fired seconds later. Fetched directly by the
      //    browser they either load or fail immediately. no-referrer is
      //    needed because the legacy host's hotlink protection 403s any
      //    request carrying a cross-origin Referer.
      //
      // 2. Cloudinary URLs (shouldSkipOptimizer): Cloudinary already serves
      //    them from its own CDN, so the extra optimizer hop adds nothing —
      //    and it is a single point of failure: when the hosting plan's
      //    image-optimization quota is exhausted the optimizer answers
      //    "402 Payment required" (OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED)
      //    for EVERY image, so all product photos fell back to the
      //    placeholder even though the files load fine from Cloudinary.
      //
      // 3. The fallback itself: a small pre-compressed webp in /public,
      //    served straight from the static CDN instead of paying a cold
      //    on-demand optimizer transform per rendered size.
      unoptimized={usingFallback || skipOptimizer}
      referrerPolicy={legacySrc ? "no-referrer" : undefined}
      onError={() => setFailed(true)}
      {...imageProps}
    />
  );
}
