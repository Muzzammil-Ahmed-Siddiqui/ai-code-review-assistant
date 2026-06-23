const { prisma, hasDatabase } = require("../db");
const { getTenantScope } = require("./tenantService");

async function getDashboardSummary(authUser) {
  if (!hasDatabase()) {
    return {
      database: "not_configured",
      tenant: {
        mode: "database_unavailable",
        allCustomers: false,
        memberships: []
      },
      totals: {
        installations: 0,
        repositories: 0,
        pullRequests: 0,
        reviews: 0
      },
      jobs: {
        queued: 0,
        running: 0,
        completed: 0,
        failed: 0,
        skipped: 0
      },
      recentJobs: [],
      recentDeliveries: [],
      connectedRepositories: []
    };
  }

  const tenant = await getTenantScope(authUser);

  if (!tenant.allCustomers && tenant.customerIds.length === 0) {
    return {
      database: "configured",
      tenant: summarizeTenant(tenant),
      totals: {
        installations: 0,
        repositories: 0,
        pullRequests: 0,
        reviews: 0
      },
      jobs: {
        queued: 0,
        running: 0,
        completed: 0,
        failed: 0,
        skipped: 0
      },
      recentJobs: [],
      recentDeliveries: [],
      connectedRepositories: []
    };
  }

  const installationWhere = tenant.allCustomers
    ? { status: "ACTIVE" }
    : { status: "ACTIVE", customerId: { in: tenant.customerIds } };
  const repositoryWhere = tenant.allCustomers
    ? { installationId: { not: null } }
    : { installation: { is: { customerId: { in: tenant.customerIds } } } };
  const pullRequestWhere = tenant.allCustomers
    ? {}
    : { repository: { installation: { is: { customerId: { in: tenant.customerIds } } } } };
  const reviewJobWhere = tenant.allCustomers
    ? {}
    : { installation: { is: { customerId: { in: tenant.customerIds } } } };
  const reviewWhere = tenant.allCustomers
    ? {}
    : { reviewJob: { installation: { is: { customerId: { in: tenant.customerIds } } } } };
  const connectedRepositories = await prisma.repository.findMany({
    where: repositoryWhere,
    orderBy: { updatedAt: "desc" },
    take: 10,
    select: {
      id: true,
      fullName: true,
      private: true,
      defaultBranch: true,
      updatedAt: true,
      installation: {
        select: {
          accountLogin: true,
          accountType: true,
          status: true
        }
      }
    }
  });
  const visibleRepositoryNames = connectedRepositories.map((repository) => repository.fullName);
  const deliveryWhere =
    tenant.allCustomers || visibleRepositoryNames.length === 0
      ? tenant.allCustomers
        ? {}
        : { repository: { in: ["__none__"] } }
      : { repository: { in: visibleRepositoryNames } };

  const [
    installations,
    repositories,
    pullRequests,
    reviews,
    queued,
    running,
    completed,
    failed,
    skipped,
    recentJobs,
    recentDeliveries
  ] = await Promise.all([
    prisma.gitHubInstallation.count({ where: installationWhere }),
    prisma.repository.count({ where: repositoryWhere }),
    prisma.pullRequest.count({ where: pullRequestWhere }),
    prisma.review.count({ where: reviewWhere }),
    prisma.reviewJob.count({ where: { ...reviewJobWhere, status: "QUEUED" } }),
    prisma.reviewJob.count({ where: { ...reviewJobWhere, status: "RUNNING" } }),
    prisma.reviewJob.count({ where: { ...reviewJobWhere, status: "COMPLETED" } }),
    prisma.reviewJob.count({ where: { ...reviewJobWhere, status: "FAILED" } }),
    prisma.reviewJob.count({ where: { ...reviewJobWhere, status: "SKIPPED" } }),
    prisma.reviewJob.findMany({
      where: reviewJobWhere,
      orderBy: { createdAt: "desc" },
      take: 8,
      select: {
        id: true,
        status: true,
        provider: true,
        repositoryName: true,
        pullNumber: true,
        attempts: true,
        maxAttempts: true,
        githubReviewId: true,
        error: true,
        createdAt: true,
        finishedAt: true
      }
    }),
    prisma.webhookDelivery.findMany({
      where: deliveryWhere,
      orderBy: { receivedAt: "desc" },
      take: 8,
      select: {
        deliveryId: true,
        event: true,
        action: true,
        repository: true,
        pullNumber: true,
        status: true,
        receivedAt: true,
        processedAt: true,
        error: true
      }
    })
  ]);

  return {
    database: "configured",
    tenant: summarizeTenant(tenant),
    totals: {
      installations,
      repositories,
      pullRequests,
      reviews
    },
    jobs: {
      queued,
      running,
      completed,
      failed,
      skipped
    },
    recentJobs: recentJobs.map(redactLargeError),
    recentDeliveries: recentDeliveries.map(redactLargeError),
    connectedRepositories
  };
}

function summarizeTenant(tenant) {
  return {
    mode: tenant.mode,
    allCustomers: tenant.allCustomers,
    memberships: (tenant.memberships || []).map((membership) => ({
      role: membership.role,
      customerId: membership.customerId,
      login: membership.customer?.login,
      accountType: membership.customer?.accountType
    }))
  };
}

function redactLargeError(record) {
  if (!record?.error) {
    return record;
  }

  return {
    ...record,
    error: String(record.error).slice(0, 280)
  };
}

module.exports = {
  getDashboardSummary
};
