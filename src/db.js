const dotenv = require("dotenv");
const { PrismaClient } = require("@prisma/client");
const { PrismaPg } = require("@prisma/adapter-pg");

dotenv.config();

const connectionString = process.env.DATABASE_URL || "";
const prisma = connectionString
  ? new PrismaClient({
      adapter: new PrismaPg({ connectionString })
    })
  : null;

function hasDatabase() {
  return Boolean(prisma);
}

async function disconnectDatabase() {
  if (prisma) {
    await prisma.$disconnect();
  }
}

module.exports = {
  prisma,
  hasDatabase,
  disconnectDatabase
};
