const { prisma, hasDatabase } = require("../db");

async function upsertAppUser(authUser) {
  if (!hasDatabase() || !authUser?.id) {
    return null;
  }

  return prisma.appUser.upsert({
    where: { supabaseUserId: authUser.id },
    update: {
      email: authUser.email || null
    },
    create: {
      supabaseUserId: authUser.id,
      email: authUser.email || null
    }
  });
}

async function getTenantScope(authUser) {
  if (!hasDatabase()) {
    return {
      mode: "database_unavailable",
      allCustomers: false,
      customerIds: [],
      memberships: []
    };
  }

  if (authUser?.provider === "shared_token") {
    return {
      mode: "admin_shared_token",
      allCustomers: true,
      customerIds: null,
      memberships: []
    };
  }

  const user = await upsertAppUser(authUser);

  if (!user) {
    return {
      mode: "anonymous",
      allCustomers: false,
      customerIds: [],
      memberships: []
    };
  }

  const memberships = await prisma.customerMembership.findMany({
    where: { userId: user.id },
    select: {
      role: true,
      customerId: true,
      customer: {
        select: {
          login: true,
          accountType: true
        }
      }
    },
    orderBy: {
      createdAt: "asc"
    }
  });

  return {
    mode: "tenant",
    allCustomers: false,
    appUserId: user.id,
    customerIds: memberships.map((membership) => membership.customerId),
    memberships
  };
}

async function linkInstallationToUser({ authUser, githubInstallationId }) {
  if (!hasDatabase()) {
    return {
      linked: false,
      reason: "database_not_configured"
    };
  }

  if (!authUser?.id) {
    return {
      linked: false,
      reason: "auth_required"
    };
  }

  if (!githubInstallationId) {
    return {
      linked: false,
      reason: "installation_id_missing"
    };
  }

  const installation = await prisma.gitHubInstallation.findUnique({
    where: { githubInstallationId: String(githubInstallationId) },
    include: { customer: true }
  });

  if (!installation?.customerId) {
    return {
      linked: false,
      reason: "installation_not_synced"
    };
  }

  const user = await upsertAppUser(authUser);

  const membership = await prisma.customerMembership.upsert({
    where: {
      userId_customerId: {
        userId: user.id,
        customerId: installation.customerId
      }
    },
    update: {
      role: "OWNER"
    },
    create: {
      userId: user.id,
      customerId: installation.customerId,
      role: "OWNER"
    },
    include: {
      customer: {
        select: {
          login: true,
          accountType: true
        }
      }
    }
  });

  return {
    linked: true,
    installationId: installation.id,
    githubInstallationId: installation.githubInstallationId,
    membership
  };
}

module.exports = {
  getTenantScope,
  linkInstallationToUser,
  upsertAppUser
};
