import { test, expect } from './lib/fixtures';
import { EP, SLA_MS } from './lib/endpoints';
import { Envelope, Hierarchy } from './lib/schemas';
import { expectOk, expectRejected, expectWithin } from './lib/sphereStagingClient';

/** Flattens the course tree into leaf learning resources. */
function leaves(node: any): any[] {
  if (!node.children?.length) return node.mimeType === 'application/vnd.ekstep.content-collection' ? [] : [node];
  return node.children.flatMap(leaves);
}

test.describe('Course catalogue & content API', () => {
  test('public course search returns Live courses (no login needed)', async ({ anonApi, td }) => {
    const r = await anonApi.post(EP.publicCourseSearch, {
      request: {
        filters: { primaryCategory: ['Course'], contentType: ['Course'], identifier: [td.course.courseId] },
      },
    });
    const body = expectOk(r, Envelope);
    const ids = (body.result.content ?? []).map((c: any) => c.identifier);
    expect(ids).toContain(td.course.courseId);
    expectWithin(r, SLA_MS.default);
  });

  test('org config form/read returns web config', async ({ api }) => {
    const r = await api.post(EP.formRead, {
      request: { type: 'org_config', subtype: '*', action: 'get', component: 'web', framework: '*', rootOrgId: '*' },
    });
    const body = expectOk(r, Envelope);
    expect(body.result.form.type).toBe('org_config');
    expect(Array.isArray(body.result.form.data.sources)).toBe(true);
  });

  test('playlist search returns playlists for the org', async ({ api, td }) => {
    const r = await api.post(EP.playlistSearch, { request: { filters: { orgId: td.orgId } } });
    const body = expectOk(r, Envelope);
    expect(body.result.count).toBeGreaterThan(0);
    expect(body.result.playlist.every((p: any) => p.orgId === td.orgId)).toBe(true);
  });

  test('course hierarchy is Live, has an open batch and leaf count matches tree', async ({ api, td }) => {
    const r = await api.get(EP.hierarchy(td.course.courseId));
    const course = expectOk(r, Hierarchy).result.content;

    expect(course.identifier).toBe(td.course.courseId);
    expect(course.batches.map((b: any) => b.batchId)).toContain(td.course.batchId);

    const leafNodes = leaves(course);
    expect(leafNodes.length, 'leafNodesCount should equal actual leaf resources').toBe(course.leafNodesCount);

    // Every leaf must have something playable
    for (const l of leafNodes) {
      expect.soft(l.artifactUrl ?? l.streamingUrl, `${l.identifier} "${l.name}" has no artifact`).toBeTruthy();
    }
    expectWithin(r, SLA_MS.default);
  });

  test('content read returns the PDF resource', async ({ api, td }) => {
    const r = await api.get(EP.contentRead(td.content.pdf));
    const body = expectOk(r, Envelope);
    expect(body.result.content.identifier).toBe(td.content.pdf);
    expect(body.result.content.mimeType).toBe('application/pdf');
    expect(body.result.content.status).toBe('Live');
  });

  test('unknown content id → not found, not a 500', async ({ api, td }) => {
    const r = await api.get(EP.hierarchy(td.invalidContentId));
    expectRejected(r, 'hierarchy of a non-existent course');
    expect(r.status, 'should be a clean 4xx, not a server error').toBeLessThan(500);
  });
});
