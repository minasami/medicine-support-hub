import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canonicalPublicPath,
  canonicalPublicUrl,
  drugDeepLink,
  absolutePublicAssetUrl,
  inviteDeepLink,
  isPublicFilePath,
  publicSiteOrigin,
  rxDeepLink,
} from "./public-site.ts";

describe("canonical public URLs", () => {
  it("keeps the site origin and root path stable", () => {
    assert.equal(publicSiteOrigin(), "https://medicinesupport.app");
    assert.equal(canonicalPublicPath("/"), "/");
    assert.equal(canonicalPublicUrl("/"), "https://medicinesupport.app/");
    assert.equal(canonicalPublicUrl("https://medicinesupport.app"), "https://medicinesupport.app/");
    assert.equal(canonicalPublicUrl("https://medicinesupport.app/"), "https://medicinesupport.app/");
  });

  it("uses trailing slashes for prerendered document routes", () => {
    assert.equal(canonicalPublicPath("/drug/1002"), "/drug/1002/");
    assert.equal(canonicalPublicPath("/drug/1002/"), "/drug/1002/");
    assert.equal(canonicalPublicUrl("/alternatives/1002"), "https://medicinesupport.app/alternatives/1002/");
    assert.equal(canonicalPublicUrl("/companies/eva-pharma"), "https://medicinesupport.app/companies/eva-pharma/");
    assert.equal(canonicalPublicUrl("/connector"), "https://medicinesupport.app/connector/");
    assert.equal(canonicalPublicUrl("/medicines"), "https://medicinesupport.app/medicines/");
  });

  it("does not add a trailing slash to files or assets", () => {
    assert.equal(isPublicFilePath("/sitemap.xml"), true);
    assert.equal(isPublicFilePath("/llms.txt"), true);
    assert.equal(isPublicFilePath("/sitemaps/products.xml"), true);
    assert.equal(isPublicFilePath("/medicine-support-hub-logo.png"), true);
    assert.equal(isPublicFilePath("/drug/1002"), false);
    assert.equal(canonicalPublicUrl("/sitemap.xml"), "https://medicinesupport.app/sitemap.xml");
    assert.equal(canonicalPublicUrl("/sitemap.xml/"), "https://medicinesupport.app/sitemap.xml");
    assert.equal(canonicalPublicUrl("/robots.txt"), "https://medicinesupport.app/robots.txt");
    assert.equal(canonicalPublicUrl("/llms.txt"), "https://medicinesupport.app/llms.txt");
    assert.equal(canonicalPublicUrl("/llms-full.txt"), "https://medicinesupport.app/llms-full.txt");
    assert.equal(canonicalPublicUrl("/sitemaps/alternatives.xml"), "https://medicinesupport.app/sitemaps/alternatives.xml");
    assert.equal(
      canonicalPublicUrl("/medicine-support-hub-logo.png"),
      "https://medicinesupport.app/medicine-support-hub-logo.png",
    );
    assert.equal(
      canonicalPublicUrl("/.well-known/apple-app-site-association"),
      "https://medicinesupport.app/.well-known/apple-app-site-association",
    );
  });

  it("preserves query strings after the canonical slash", () => {
    assert.equal(canonicalPublicUrl("/invite?ref=abc"), "https://medicinesupport.app/invite/?ref=abc");
    assert.equal(inviteDeepLink("xyz"), "https://medicinesupport.app/invite/?ref=xyz");
  });

  it("builds product and prescription deep links with a trailing slash", () => {
    assert.equal(drugDeepLink(1002), "https://medicinesupport.app/drug/1002/");
    assert.equal(drugDeepLink("n~Concor 5"), "https://medicinesupport.app/drug/n~Concor%205/");
    assert.equal(rxDeepLink("abc"), "https://medicinesupport.app/rx/abc/");
  });

  it("does not rewrite off-origin or extensionless asset URLs, and treats // as a path", () => {
    const storage =
      "https://appwrite.medicinesupport.app/v1/storage/buckets/logos/files/abc/view?project=6a54ac3a00272c02d6e0";
    assert.equal(canonicalPublicUrl(storage), storage);
    assert.equal(absolutePublicAssetUrl(storage), storage);
    assert.equal(
      canonicalPublicUrl("https://cdn.example.com/img/no-extension"),
      "https://cdn.example.com/img/no-extension",
    );
    assert.equal(canonicalPublicUrl("//medicines"), "https://medicinesupport.app/medicines/");
    assert.equal(canonicalPublicUrl("https://[bad"), "https://medicinesupport.app/");
    assert.equal(absolutePublicAssetUrl("https://[bad"), null);
    assert.equal(
      absolutePublicAssetUrl("/medicine-support-hub-logo.png"),
      "https://medicinesupport.app/medicine-support-hub-logo.png",
    );
  });
});
