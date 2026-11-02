import { z } from 'zod';

/** Standard Sunbird response envelope. `params.status` casing varies across services. */
export const Envelope = z.object({
  id: z.string().optional(), // publicSearch & forum/tags omit id/params
  params: z
    .object({ status: z.string().nullable().optional(), err: z.any().optional() })
    .passthrough()
    .optional(),
  responseCode: z.literal('OK'),
  result: z.any(),
});

export const UserRead = Envelope.extend({
  result: z.object({
    response: z
      .object({
        id: z.string().uuid(),
        firstName: z.string(),
        rootOrgId: z.string(),
        channel: z.string(),
        profileDetails: z.object({ profileReq: z.object({}).passthrough() }).passthrough(),
      })
      .passthrough(),
  }),
});

const HierarchyNode: z.ZodType<any> = z.lazy(() =>
  z
    .object({
      identifier: z.string().startsWith('do_'),
      name: z.string(),
      mimeType: z.string(),
      primaryCategory: z.string(),
      children: z.array(HierarchyNode).optional(),
    })
    .passthrough(),
);

export const Hierarchy = Envelope.extend({
  result: z.object({
    content: HierarchyNode.and(
      z
        .object({
          status: z.literal('Live'),
          leafNodesCount: z.number().int().positive(),
          batches: z
            .array(z.object({ batchId: z.string(), status: z.number(), enrollmentType: z.string() }).passthrough())
            .min(1),
        })
        .passthrough(),
    ),
  }),
});

export const EnrolmentList = Envelope.extend({
  result: z.object({
    courses: z.array(
      z
        .object({
          courseId: z.string(),
          batchId: z.string(),
          status: z.number().int().min(0).max(2),
          completionPercentage: z.number().min(0).max(100),
          leafNodesCount: z.number().int().nullable().optional(),
        })
        .passthrough(),
    ),
  }),
});

export const ContentState = z
  .object({
    contentId: z.string(),
    courseId: z.string(),
    batchId: z.string(),
    status: z.number().int().min(0).max(2),
    completionPercentage: z.number().min(0).max(100),
  })
  .passthrough();

export const ProgressRead = Envelope.extend({
  result: z.object({ contentList: z.array(ContentState) }),
});

export const QuizArtifact = z.object({
  isAssessment: z.boolean(),
  passPercentage: z.number().min(0).max(100),
  timeLimit: z.number().int().nonnegative(),
  randomCount: z.number().int().nonnegative().optional(),
  questions: z
    .array(
      z
        .object({
          questionId: z.string(),
          question: z.string().min(1),
          questionType: z.enum(['mcq-sca', 'mcq-mca', 'fitb', 'mtf']),
          options: z
            .array(z.object({ optionId: z.string(), text: z.string(), isCorrect: z.boolean().optional() }).passthrough())
            .min(2),
        })
        .passthrough(),
    )
    .min(1),
});

export const RatingsSummary = Envelope.extend({
  result: z.object({
    response: z
      .object({
        activityId: z.string(),
        total_number_of_ratings: z.number().int().nonnegative(),
        sum_of_total_ratings: z.number().nonnegative(),
      })
      .passthrough(),
  }),
});

/** ssoLogin/login is NOT a Sunbird envelope: { msg, status, token? }. */
export const LoginSuccess = z.object({
  status: z.literal('success'),
  msg: z.string(),
  token: z
    .object({
      access_token: z.string().min(20),
      refresh_token: z.string().min(20),
      expires_in: z.number().int().positive(),
      token_type: z.string(),
    })
    .passthrough(),
});

export const LoginError = z.object({ status: z.literal('error'), msg: z.string() }).passthrough();
