/* eslint-disable @typescript-eslint/no-unused-vars -- CloudFront calls handler() itself */
// CloudFront Function, viewer request, runtime cloudfront-js-2.0. Not a Node.js module:
// CloudFront calls handler() itself, and this file is uploaded as it is written.
//
// The site is built as folders (/privacy/index.html), and a private bucket has no index pages.
// So, before the cache is asked:
//   /privacy/   is read from /privacy/index.html
//   /privacy    is sent to /privacy/ (301), so that every page has one address
//   /og/a.png   anything with a file extension is left alone
//
// The redirect is only written for a plain path. A path with an empty part (//example.com) or
// any character outside the list below goes through untouched and ends as "not found": a
// Location header built from it could point at another site.

var PLAIN_PATH = /^(\/[A-Za-z0-9._~-]+)+$/;

function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
    return request;
  }

  var lastPart = uri.slice(uri.lastIndexOf('/') + 1);
  if (lastPart.indexOf('.') === -1 && PLAIN_PATH.test(uri)) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: uri + '/' } },
    };
  }

  return request;
}
