export async function main(ns) {
  ns.sleep(1000); // missing await
  ns.gang.getMemberNames();
}
